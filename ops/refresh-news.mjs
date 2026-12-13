#!/usr/bin/env node
/**
 * 每日新闻采集：把一手来源的 AI 新闻写进 data/news/latest.json。
 *
 * 设计原则
 * - 只收编可核对的一手/一线报道，按「模型 / Agent / 行业 / 研究」四类归档。
 * - 按来源限流（每家最多 6 条/次）、按价值排序（先新后旧），不做全文抓取。
 * - 幂等：同一 URL / 同一标题不会重复入库；已有条目（含人工译文）原样保留。
 * - 失败不阻断：单个来源挂掉只跳过它，全部失败则不动已有文件。
 *
 * 由 .github/workflows/daily.yml 每天北京时间 01:30 前后调用。
 * 本地手动跑：node ops/refresh-news.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'data', 'news', 'latest.json');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 AgentNewsBot/1.0';
const KEEP_DAYS = 14; // 自动条目保留窗口
const MAX_ITEMS = 200; // 总条数上限
/** 只接收最近几天的条目：默认 2 天（每日增量）；补抓历史用 --window=7 */
const FRESH_DAYS = (() => {
  const arg = process.argv.find((a) => a.startsWith('--window='));
  const n = arg ? Number.parseInt(arg.split('=')[1], 10) : 2;
  return Number.isFinite(n) && n > 0 ? n : 2;
})();

const CATEGORIES = ['models', 'agents', 'industry', 'research'];

const SOURCES = [
  { name: 'OpenAI', url: 'https://openai.com/news/rss.xml', kind: 'rss', cap: 6 },
  { name: 'Anthropic', url: 'https://www.anthropic.com/news', kind: 'anthropic', cap: 6 },
  { name: 'Google', url: 'https://blog.google/technology/ai/rss/', kind: 'rss', cap: 6 },
  {
    name: 'The Verge',
    url: 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml',
    kind: 'rss',
    cap: 8,
  },
  {
    name: 'TechCrunch',
    url: 'https://techcrunch.com/category/artificial-intelligence/feed/',
    kind: 'rss',
    cap: 7,
  },
  { name: 'MIT Technology Review', url: 'https://www.technologyreview.com/topic/artificial-intelligence/feed/', kind: 'rss', cap: 5 },
  { name: 'Hugging Face', url: 'https://huggingface.co/blog/feed.xml', kind: 'rss', cap: 5 },
  { name: 'GitHub', url: 'https://github.blog/ai-and-ml/feed/', kind: 'rss', cap: 5 },
  { name: 'arXiv cs.AI', url: 'https://rss.arxiv.org/rss/cs.AI', kind: 'rss', cap: 3, fallback: 'research' },
];

/* ── 文本工具 ─────────────────────────────────────────── */

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  mdash: '—',
  ndash: '–',
  hellip: '…',
  rsquo: '’',
  lsquo: '‘',
  ldquo: '“',
  rdquo: '”',
  middot: '·',
  copy: '©',
  reg: '®',
  trade: '™',
};

function decode(s) {
  return String(s)
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(Number.parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number.parseInt(d, 10)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}

function text(s) {
  return decode(
    decode(String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')).replace(/<[^>]*>/g, ' '),
  )
    .replace(/[\u200B-\u200F\u2028\u2029\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTitleSuffix(title) {
  return title
    .replace(/\s+[|–—-]\s+(TechCrunch|The Verge|MIT Technology Review|Hugging Face|GitHub Blog)\s*$/i, '')
    .trim();
}

function cleanSummary(raw) {
  let s = text(raw);
  s = s.replace(/The post .+? appeared first on .+$/i, '').trim();
  if (s.length > 240) s = `${s.slice(0, 237).replace(/\s+\S*$/, '')}…`;
  return s;
}

function parseDate(raw) {
  if (!raw) return null;
  const d = new Date(text(raw));
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

/** 北京时间日期（与 data/ 其他文件口径一致） */
function beijingToday() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function daysAgo(iso, today) {
  const a = new Date(`${iso}T00:00:00Z`).getTime();
  const b = new Date(`${today}T00:00:00Z`).getTime();
  return Math.round((b - a) / 86400000);
}

/* ── 价值判断 ─────────────────────────────────────────── */

const AI_RELEVANT =
  /\b(a\.?i\.?|artificial intelligence|llm|large language model|foundation model|agent|agentic|openai|anthropic|claude|chatgpt|gpt|gemini|llama|mistral|deepseek|qwen|grok|copilot|inference|machine learning|neural|transformer|mcp|hugging face|generative|multimodal|reasoning model|diffusion)\b/i;

const MODEL_HINTS =
  /\b(gpt[- ]?\d|claude [a-z]+ ?\d|claude \d|gemini \d|llama ?\d|mistral|qwen ?\d|deepseek[- ]?\w+|grok[- ]?\d|new (frontier )?model|model (release|launch|update)|world model|built an ai model|releases? (a |an |its )?(new )?(frontier )?model|introducing .{0,40}(model|gpt|claude|gemini)|flagship model|open[- ]weight|context window|price (drop|cut)|pricing update|benchmark score|state[- ]of[- ]the[- ]art)\b/i;
const AGENT_HINTS =
  /\b(agent|agentic|coding agent|code agent|mcp|copilot|claude code|codex|ide|tool (use|calling)|workflow|automation|a2a|skills|sdk|developer tool|open[- ]source|library|runtime|serving|inference|deploy(ment)?|infrastructure|buckets?|storage|streaming|s3|gpu|fine[- ]tun|quantiz\w*|cli|plugin|extension)\b/i;
const RESEARCH_HINTS =
  /\b(paper|arxiv|benchmark|eval(uation)?|study|research(ers)?|safety|alignment|red[- ]team|security|vulnerab\w*|attack\w*|interpretab\w*|dataset|watermark\w*|detector|provenance|jailbreak\w*|memory)\b/i;
const INDUSTRY_HINTS =
  /\b(funding|raises?|valuation|ipo|initial public offering|acquire|acquisition|merger|partnership|deal|policy|regulation|lawsuit|lawmakers|government|white house|congress|senate|nationaliz|invest|revenue|layoff|hiring|ceo|board|stock)\b/i;
const STRONG_INDUSTRY =
  /\b(lawmakers?|policy|regulation|lawsuit|government|white house|congress|senate|nationaliz\w*|funding round|raises? \$|valuation|ipo|initial public offering|acquire[sd]?|acquisition|merger|multiyear agreement|revenue|layoff)\b/i;

/** 与 AI 无关的营销 / 广告页，直接丢弃 */
const OFF_TOPIC = /\/(marketingplatform|ads|shopping|travel|sports)\//i;

/** 企业公关与低信息量条目：不值得占首页位置 */
const LOW_VALUE =
  /\b(honoring|human rights|privacy information|terms of (service|use)|australian users|security tips|how to secure|fan films?|housing accelerator|investing in [A-Z][a-z]+)\b/i;

/** 同一模型/产品发布的多家报道只留一条（先到先得，优先一手来源） */
const STORY_TOKEN =
  /\b(gpt[- ]?\d+(?:\.\d+)?|claude (?:fable|opus|sonnet|haiku) ?\d+(?:\.\d+)?|gemini \d+(?:\.\d+)?|llama ?\d+(?:\.\d+)?|astra|synthid)\b/gi;

function storyKeys(item) {
  const hay = `${item.title} ${item.summary ?? ''}`;
  return [...hay.matchAll(STORY_TOKEN)].map((m) => m[0].toLowerCase().replace(/\s+/g, ' '));
}

function categorize(item, source) {
  const hay = `${item.title} ${item.summary}`;
  // 政策、资本、人事类报道优先按行业归档，避免被 safety / security 等词带偏
  if (STRONG_INDUSTRY.test(hay) && !MODEL_HINTS.test(item.title)) return 'industry';
  if (MODEL_HINTS.test(hay)) return 'models';
  if (RESEARCH_HINTS.test(hay)) return 'research';
  if (AGENT_HINTS.test(hay)) return 'agents';
  if (INDUSTRY_HINTS.test(hay)) return 'industry';
  return source.fallback ?? 'industry';
}

function urlKey(u) {
  try {
    const url = new URL(u);
    url.hash = '';
    url.search = '';
    return `${url.host}${url.pathname}`.replace(/\/+$/, '').toLowerCase();
  } catch {
    return String(u).trim().toLowerCase();
  }
}

function titleKey(t) {
  return t
    .toLowerCase()
    .replace(/[^a-z0-9一-鿿]+/g, '')
    .slice(0, 90);
}

/* ── 抓取与解析 ───────────────────────────────────────── */

async function fetchText(url) {
  const res = await fetch(url, {
    headers: { 'user-agent': UA, accept: 'application/rss+xml, application/xml, text/html;q=0.8' },
    signal: AbortSignal.timeout(25000),
    redirect: 'follow',
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

function parseFeed(xml) {
  const out = [];
  const blockRe = /<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g;
  for (const m of xml.matchAll(blockRe)) {
    const block = m[2];
    const title = text((block.match(/<title[^>]*>([\s\S]*?)<\/title>/) ?? [])[1] ?? '');
    if (!title) continue;
    const link =
      (block.match(/<link[^>]*href="([^"]+)"/) ?? [])[1] ??
      text((block.match(/<link(?:\s[^>]*)?>([\s\S]*?)<\/link>/) ?? [])[1] ?? '');
    if (!/^https?:\/\//.test(link)) continue;
    const date = parseDate(
      (block.match(/<(?:pubDate|published|updated|dc:date)>([\s\S]*?)<\/(?:pubDate|published|updated|dc:date)>/) ?? [])[1],
    );
    const summary = cleanSummary(
      (block.match(/<(?:description|summary|content:encoded)[^>]*>([\s\S]*?)<\/(?:description|summary|content:encoded)>/) ?? [])[1] ??
        '',
    );
    out.push({ title: stripTitleSuffix(title), url: link.trim(), date, summary });
  }
  return out;
}

function parseAnthropic(html) {
  const out = [];
  const re = /<a[^>]+href="\/news\/([a-z0-9-]+)"[^>]*>\s*<h[23][^>]*>([\s\S]*?)<\/h[23]>(?:\s*<p[^>]*>([\s\S]*?)<\/p>)?/g;
  const seen = new Set();
  for (const m of html.matchAll(re)) {
    const slug = m[1];
    if (seen.has(slug)) continue;
    // 分类页 / 标签页不是文章
    if (['announcements', 'features', 'research', 'policy'].includes(slug)) continue;
    const before = html.slice(Math.max(0, m.index - 2200), m.index);
    const times = [...before.matchAll(/<time[^>]*>([^<]+)<\/time>/g)];
    const date = parseDate(times.length ? times[times.length - 1][1] : '');
    const title = text(m[2]);
    if (!title) continue;
    seen.add(slug);
    out.push({
      title: stripTitleSuffix(title),
      url: `https://www.anthropic.com/news/${slug}`,
      date,
      summary: cleanSummary(m[3] ?? ''),
    });
  }
  return out;
}

/* ── 主流程 ───────────────────────────────────────────── */

const REBUILD = process.argv.includes('--rebuild');

function readExisting() {
  if (!existsSync(OUT)) return { updated: null, items: [] };
  try {
    const feed = JSON.parse(readFileSync(OUT, 'utf8'));
    if (!feed || !Array.isArray(feed.items)) return { updated: null, items: [] };
    // --rebuild：丢弃自动采集的旧条目，只保留人工筛选（含译文）的种子
    const items = REBUILD ? feed.items.filter((i) => i.curated === true) : feed.items;
    return { updated: feed.updated ?? null, items };
  } catch {
    return { updated: null, items: [] };
  }
}

async function main() {
  const today = beijingToday();
  const existing = readExisting();
  const seenUrls = new Set(existing.items.map((i) => urlKey(i.url)));
  const seenTitles = new Set(existing.items.map((i) => titleKey(i.title)));
  const storySeen = new Map();
  for (const i of existing.items) {
    for (const k of storyKeys(i)) storySeen.set(k, i.date);
  }
  const fresh = [];
  const report = [];

  for (const source of SOURCES) {
    let items;
    try {
      const body = await fetchText(source.url);
      items = source.kind === 'anthropic' ? parseAnthropic(body) : parseFeed(body, source);
    } catch (err) {
      report.push(`${source.name}: FAIL ${err.message}`);
      continue;
    }

    let added = 0;
    for (const item of items) {
      if (added >= source.cap) break;
      if (!item.date) continue;
      const age = daysAgo(item.date, today);
      if (age < 0 || age > FRESH_DAYS) continue;
      if (OFF_TOPIC.test(item.url) || OFF_TOPIC.test(item.title)) continue;
      if (LOW_VALUE.test(item.title)) continue;
      if (!AI_RELEVANT.test(`${item.title} ${item.summary}`)) continue;
      const uk = urlKey(item.url);
      const tk = titleKey(item.title);
      if (seenUrls.has(uk) || seenTitles.has(tk)) continue;
      // 同一模型/产品的重复报道：3 天内已有同类头条就不再收
      const dupStory = storyKeys(item).some((k) => {
        const prev = storySeen.get(k);
        return prev != null && daysAgo(prev, today) <= 3;
      });
      if (dupStory) continue;
      seenUrls.add(uk);
      seenTitles.add(tk);
      for (const k of storyKeys(item)) storySeen.set(k, item.date);
      fresh.push({
        source: source.name,
        date: item.date,
        url: item.url,
        title: item.title,
        summary: item.summary,
        category: categorize(item, source),
      });
      added += 1;
    }
    report.push(`${source.name}: ${added}/${items.length} in window`);
  }

  // 今天没有新条目也不报错：继续留着滚动窗口里的旧条目
  const all = [...existing.items, ...fresh]
    .filter((i) => i?.url && i.title && i.date)
    .filter((i) => i.curated === true || daysAgo(i.date, today) <= KEEP_DAYS)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, MAX_ITEMS);

  // 分类兜底：输入数据里出现未知分类时归到 industry
  for (const i of all) if (!CATEGORIES.includes(i.category)) i.category = 'industry';

  const updated = fresh.length > 0 ? today : (existing.updated ?? today);
  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, `${JSON.stringify({ updated, items: all }, null, 2)}\n`);

  console.log(`news: ${fresh.length} new, ${all.length} total, updated ${updated}`);
  for (const line of report) console.log(`  ${line}`);
}

main().catch((err) => {
  // 采集失败不阻断每日构建：保留上一次的新闻文件
  console.error(`news: refresh failed -> ${err.message}`);
  process.exitCode = 0;
});
