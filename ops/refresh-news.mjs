#!/usr/bin/env node
import { join } from 'node:path';
import { beijingDate, decodeEntities, fetchText, ROOT, readJson, writeJson } from './lib/common.mjs';

const OUT = join(ROOT, 'data', 'news', 'latest.json');
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 AgentNewsBot/1.0';
const KEEP_DAYS = 14, MAX_ITEMS = 200;
const wArg = process.argv.find((a) => a.startsWith('--window='));
const wn = wArg ? Number.parseInt(wArg.split('=')[1], 10) : 2;
const FRESH_DAYS = Number.isFinite(wn) && wn > 0 ? wn : 2;
const CATEGORIES = ['models', 'agents', 'industry', 'research'];
const SOURCES = [
  ['OpenAI', 'https://openai.com/news/rss.xml', 'rss', 6], ['Anthropic', 'https://www.anthropic.com/news', 'anthropic', 6],
  ['Google', 'https://blog.google/technology/ai/rss/', 'rss', 6], ['The Verge', 'https://www.theverge.com/rss/ai-artificial-intelligence/index.xml', 'rss', 8],
  ['TechCrunch', 'https://techcrunch.com/category/artificial-intelligence/feed/', 'rss', 7], ['MIT Technology Review', 'https://www.technologyreview.com/topic/artificial-intelligence/feed/', 'rss', 5],
  ['Hugging Face', 'https://huggingface.co/blog/feed.xml', 'rss', 5], ['GitHub', 'https://github.blog/ai-and-ml/feed/', 'rss', 5],
  ['arXiv cs.AI', 'https://rss.arxiv.org/rss/cs.AI', 'rss', 3, 'research'],
].map(([name, url, kind, cap, fallback]) => ({ name, url, kind, cap, fallback }));
function text(s) {
  const raw = String(s).replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]*>/g, ' ');
  return decodeEntities(decodeEntities(raw)).replace(/[\u200B-\u200F\u2028\u2029\uFEFF]/g, '').replace(/\s+/g, ' ').trim();
}
const stripTitleSuffix = (title) => title.replace(/\s+[|–—-]\s+(TechCrunch|The Verge|MIT Technology Review|Hugging Face|GitHub Blog)\s*$/i, '').trim();
const cleanSummary = (raw) => { const s = text(raw).replace(/The post .+? appeared first on .+$/i, '').trim(); return s.length > 240 ? `${s.slice(0, 237).replace(/\s+\S*$/, '')}…` : s; };
const parseDate = (raw) => { if (!raw) return null; const d = new Date(text(raw)); return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10); };
const daysAgo = (iso, today) => Math.round((new Date(`${today}T00:00:00Z`).getTime() - new Date(`${iso}T00:00:00Z`).getTime()) / 86400000);
const AI_RELEVANT = /\b(a\.?i\.?|artificial intelligence|llm|large language model|foundation model|agent|agentic|openai|anthropic|claude|chatgpt|gpt|gemini|llama|mistral|deepseek|qwen|grok|copilot|inference|machine learning|neural|transformer|mcp|hugging face|generative|multimodal|reasoning model|diffusion)\b/i;
const MODEL_HINTS = /\b(gpt[- ]?\d|claude [a-z]+ ?\d|claude \d|gemini \d|llama ?\d|mistral|qwen ?\d|deepseek[- ]?\w+|grok[- ]?\d|new (frontier )?model|model (release|launch|update)|world model|built an ai model|releases? (a |an |its )?(new )?(frontier )?model|introducing .{0,40}(model|gpt|claude|gemini)|flagship model|open[- ]weight|context window|price (drop|cut)|pricing update|benchmark score|state[- ]of[- ]the[- ]art)\b/i;
const AGENT_HINTS = /\b(agent|agentic|coding agent|code agent|mcp|copilot|claude code|codex|ide|tool (use|calling)|workflow|automation|a2a|skills|sdk|developer tool|open[- ]source|library|runtime|serving|inference|deploy(ment)?|infrastructure|buckets?|storage|streaming|s3|gpu|fine[- ]tun|quantiz\w*|cli|plugin|extension)\b/i;
const RESEARCH_HINTS = /\b(paper|arxiv|benchmark|eval(uation)?|study|research(ers)?|safety|alignment|red[- ]team|security|vulnerab\w*|attack\w*|interpretab\w*|dataset|watermark\w*|detector|provenance|jailbreak\w*|memory)\b/i;
const INDUSTRY_HINTS = /\b(funding|raises?|valuation|ipo|initial public offering|acquire|acquisition|merger|partnership|deal|policy|regulation|lawsuit|lawmakers|government|white house|congress|senate|nationaliz|invest|revenue|layoff|hiring|ceo|board|stock)\b/i;
const STRONG_INDUSTRY = /\b(lawmakers?|policy|regulation|lawsuit|government|white house|congress|senate|nationaliz\w*|funding round|raises? \$|valuation|ipo|initial public offering|acquire[sd]?|acquisition|merger|multiyear agreement|revenue|layoff)\b/i;
const OFF_TOPIC = /\/(marketingplatform|ads|shopping|travel|sports)\//i;
const LOW_VALUE = /\b(honoring|human rights|privacy information|terms of (service|use)|australian users|security tips|how to secure|fan films?|housing accelerator|investing in [A-Z][a-z]+)\b/i;
const STORY_TOKEN = /\b(gpt[- ]?\d+(?:\.\d+)?|claude (?:fable|opus|sonnet|haiku) ?\d+(?:\.\d+)?|gemini \d+(?:\.\d+)?|llama ?\d+(?:\.\d+)?|astra|synthid)\b/gi;
const storyKeys = (item) => [...`${item.title} ${item.summary ?? ''}`.matchAll(STORY_TOKEN)].map((m) => m[0].toLowerCase().replace(/\s+/g, ' '));
function categorize(item, source) {
  const hay = `${item.title} ${item.summary}`;
  if (STRONG_INDUSTRY.test(hay) && !MODEL_HINTS.test(item.title)) return 'industry';
  if (MODEL_HINTS.test(hay)) return 'models';
  if (RESEARCH_HINTS.test(hay)) return 'research';
  if (AGENT_HINTS.test(hay)) return 'agents';
  return INDUSTRY_HINTS.test(hay) ? 'industry' : (source.fallback ?? 'industry');
}
const urlKey = (u) => { try { const url = new URL(u); url.hash = ''; url.search = ''; return `${url.host}${url.pathname}`.replace(/\/+$/, '').toLowerCase(); } catch { return String(u).trim().toLowerCase(); } };
const titleKey = (t) => t.toLowerCase().replace(/[^a-z0-9一-鿿]+/g, '').slice(0, 90);
const fetchNews = (url) => fetchText(url, { timeoutMs: 25000, headers: { 'user-agent': UA, accept: 'application/rss+xml, application/xml, text/html;q=0.8' } });
function parseFeed(xml) {
  const out = [];
  for (const m of xml.matchAll(/<(item|entry)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/g)) {
    const block = m[2], title = text((block.match(/<title[^>]*>([\s\S]*?)<\/title>/) ?? [])[1] ?? '');
    if (!title) continue;
    const link = (block.match(/<link[^>]*href="([^"]+)"/) ?? [])[1] ?? text((block.match(/<link(?:\s[^>]*)?>([\s\S]*?)<\/link>/) ?? [])[1] ?? '');
    if (!/^https?:\/\//.test(link)) continue;
    const date = parseDate((block.match(/<(?:pubDate|published|updated|dc:date)>([\s\S]*?)<\/(?:pubDate|published|updated|dc:date)>/) ?? [])[1]);
    const summary = cleanSummary((block.match(/<(?:description|summary|content:encoded)[^>]*>([\s\S]*?)<\/(?:description|summary|content:encoded)>/) ?? [])[1] ?? '');
    out.push({ title: stripTitleSuffix(title), url: link.trim(), date, summary });
  }
  return out;
}
function parseAnthropic(html) {
  const out = [], seen = new Set();
  const re = /<a[^>]+href="\/news\/([a-z0-9-]+)"[^>]*>\s*<h[23][^>]*>([\s\S]*?)<\/h[23]>(?:\s*<p[^>]*>([\s\S]*?)<\/p>)?/g;
  for (const m of html.matchAll(re)) {
    const slug = m[1];
    if (seen.has(slug) || ['announcements', 'features', 'research', 'policy'].includes(slug)) continue;
    const before = html.slice(Math.max(0, m.index - 2200), m.index);
    const times = [...before.matchAll(/<time[^>]*>([^<]+)<\/time>/g)];
    const title = text(m[2]);
    if (!title) continue;
    seen.add(slug);
    out.push({ title: stripTitleSuffix(title), url: `https://www.anthropic.com/news/${slug}`, date: parseDate(times.length ? times[times.length - 1][1] : ''), summary: cleanSummary(m[3] ?? '') });
  }
  return out;
}
const REBUILD = process.argv.includes('--rebuild');
const readExisting = async () => {
  const feed = await readJson(OUT);
  return !feed || !Array.isArray(feed.items) ? { updated: null, items: [] } : { updated: feed.updated ?? null, items: REBUILD ? feed.items.filter((i) => i.curated === true) : feed.items };
};
async function main() {
  const today = beijingDate(), existing = await readExisting();
  const seenUrls = new Set(existing.items.map((i) => urlKey(i.url))), seenTitles = new Set(existing.items.map((i) => titleKey(i.title))), storySeen = new Map();
  for (const i of existing.items) for (const k of storyKeys(i)) storySeen.set(k, i.date);
  const fresh = [], report = [];
  for (const source of SOURCES) {
    let items;
    try {
      const body = await fetchNews(source.url);
      items = source.kind === 'anthropic' ? parseAnthropic(body) : parseFeed(body);
    } catch (err) { report.push(`${source.name}: FAIL ${err.message}`); continue; }
    let added = 0;
    for (const item of items) {
      const age = item.date ? daysAgo(item.date, today) : -1;
      if (added >= source.cap) break;
      if (!item.date || age < 0 || age > FRESH_DAYS) continue;
      if (OFF_TOPIC.test(item.url) || OFF_TOPIC.test(item.title) || LOW_VALUE.test(item.title)) continue;
      if (!AI_RELEVANT.test(`${item.title} ${item.summary}`)) continue;
      const uk = urlKey(item.url), tk = titleKey(item.title);
      if (seenUrls.has(uk) || seenTitles.has(tk)) continue;
      if (storyKeys(item).some((k) => storySeen.get(k) != null && daysAgo(storySeen.get(k), today) <= 3)) continue;
      seenUrls.add(uk); seenTitles.add(tk);
      for (const k of storyKeys(item)) storySeen.set(k, item.date);
      fresh.push({ source: source.name, date: item.date, url: item.url, title: item.title, summary: item.summary, category: categorize(item, source) });
      added += 1;
    }
    report.push(`${source.name}: ${added}/${items.length} in window`);
  }
  const all = [...existing.items, ...fresh].filter((i) => i?.url && i.title && i.date).filter((i) => i.curated === true || daysAgo(i.date, today) <= KEEP_DAYS).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, MAX_ITEMS);
  for (const i of all) if (!CATEGORIES.includes(i.category)) i.category = 'industry';
  const updated = fresh.length > 0 ? today : (existing.updated ?? today);
  await writeJson(OUT, { updated, items: all });
  console.log(`news: ${fresh.length} new, ${all.length} total, updated ${updated}`);
  for (const line of report) console.log(`  ${line}`);
}
main().catch((err) => { console.error(`news: refresh failed -> ${err.message}`); process.exitCode = 0; });
