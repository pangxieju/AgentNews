import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Lang } from '../i18n/dict';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const NEWS_FILE = join(ROOT, 'data', 'news', 'latest.json');

export const NEWS_CATEGORIES = ['models', 'agents', 'industry', 'research'] as const;
export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

export type NewsItem = {
  source: string;
  /** ISO 日期，展示时只取月-日 */
  date: string;
  url: string;
  title: string;
  /** 人工翻译的中文标题；自动条目没有 */
  titleZh?: string;
  summary?: string;
  summaryZh?: string;
  category: NewsCategory;
  curated?: boolean;
};

export type NewsFeed = {
  updated: string;
  items: NewsItem[];
};

/**
 * 兜底清单：data/news/latest.json 缺失时保证构建成功。
 * 与 data/news/latest.json 中的种子条目保持一致。
 */
const FALLBACK: NewsFeed = {
  updated: '2026-12-13',
  items: [
    {
      source: 'OpenAI',
      date: '2026-12-11',
      url: 'https://openai.com/index/introducing-gpt-6-3-astra',
      title: 'Introducing GPT-6.3 Astra',
      titleZh: 'OpenAI 发布 GPT-6.3 Astra',
      summary: "Astra is OpenAI's new flagship model for long-horizon coding, research and agentic work.",
      summaryZh: 'Astra 是 OpenAI 面向长任务编码、研究与 agent 工作流的新旗舰模型。',
      category: 'models',
      curated: true,
    },
    {
      source: 'Google',
      date: '2026-12-09',
      url: 'https://blog.google/innovation-and-ai/technology/developers-tools/google-ai-ultra-eligible-coding-agents/',
      title: 'Google AI Ultra now works inside eligible coding agents',
      titleZh: 'Google AI Ultra 订阅接入受支持的编码 agent',
      summary: 'Ultra subscribers can use their plan inside third-party coding agents.',
      summaryZh: 'Ultra 订阅用户可以在第三方编码 agent 里使用自己的套餐。',
      category: 'agents',
      curated: true,
    },
    {
      source: 'Anthropic',
      date: '2026-11-20',
      url: 'https://www.anthropic.com/news/ipo-close',
      title: 'Anthropic closes its initial public offering',
      titleZh: 'Anthropic 完成 IPO 交割',
      summary: 'Anthropic announced the closing of its initial public offering.',
      summaryZh: 'Anthropic 宣布完成首次公开募股的交割。',
      category: 'industry',
      curated: true,
    },
  ],
};

function isValidFeed(x: unknown): x is NewsFeed {
  if (!x || typeof x !== 'object') return false;
  const f = x as NewsFeed;
  return typeof f.updated === 'string' && Array.isArray(f.items);
}

/** 构建时读取每日采集的新闻；文件缺失 / 损坏 → 兜底清单 */
export function loadNews(): NewsFeed {
  try {
    if (!existsSync(NEWS_FILE)) return FALLBACK;
    const raw = readFileSync(NEWS_FILE, 'utf8');
    const parsed: unknown = JSON.parse(raw);
    if (!isValidFeed(parsed) || parsed.items.length === 0) return FALLBACK;
    const items = parsed.items.filter(
      (i): i is NewsItem =>
        !!i &&
        typeof i.url === 'string' &&
        /^https?:\/\//.test(i.url) &&
        typeof i.title === 'string' &&
        typeof i.date === 'string' &&
        (NEWS_CATEGORIES as readonly string[]).includes(i.category),
    );
    if (items.length === 0) return FALLBACK;
    return { updated: parsed.updated, items };
  } catch {
    return FALLBACK;
  }
}

export function newsTitle(item: NewsItem, lang: Lang): string {
  return lang === 'zh' ? item.titleZh ?? item.title : item.title;
}

export function newsSummary(item: NewsItem, lang: Lang): string {
  return lang === 'zh' ? item.summaryZh ?? item.summary ?? '' : item.summary ?? '';
}

/** 日期倒序；同一天把模型 / agent / 研究排在行业前面，首页更像新闻而不是财报 */
const CATEGORY_WEIGHT: Record<NewsCategory, number> = {
  models: 0,
  agents: 1,
  research: 2,
  industry: 3,
};

export function sortNews(items: NewsItem[]): NewsItem[] {
  return [...items].sort((a, b) => {
    if (a.date !== b.date) return a.date < b.date ? 1 : -1;
    return CATEGORY_WEIGHT[a.category] - CATEGORY_WEIGHT[b.category];
  });
}

/** 首页精选：先每个模块取最新一条，再按时间补足，避免首页被单一模块刷屏 */
export function featuredNews(items: NewsItem[], limit = 6): NewsItem[] {
  const sorted = sortNews(items);
  const picked: NewsItem[] = [];
  const seenCategory = new Set<NewsCategory>();
  for (const item of sorted) {
    if (picked.length >= limit) break;
    if (seenCategory.has(item.category)) continue;
    seenCategory.add(item.category);
    picked.push(item);
  }
  // 第二轮：同一模块最多再补一条，避免尾部被单一模块占满
  for (const item of sorted) {
    if (picked.length >= limit) break;
    if (picked.includes(item)) continue;
    if (picked.filter((p) => p.category === item.category).length >= 2) continue;
    picked.push(item);
  }
  // 兜底：仍不满时按时间补
  for (const item of sorted) {
    if (picked.length >= limit) break;
    if (!picked.includes(item)) picked.push(item);
  }
  // 展示顺序按模块价值：模型 → agent → 研究 → 行业
  return picked
    .sort(
      (a, b) =>
        CATEGORY_WEIGHT[a.category] - CATEGORY_WEIGHT[b.category] ||
        (a.date < b.date ? 1 : a.date > b.date ? -1 : 0),
    )
    .slice(0, limit);
}

export function categoryNews(items: NewsItem[], category: NewsCategory, limit?: number): NewsItem[] {
  const list = sortNews(items.filter((i) => i.category === category));
  return limit ? list.slice(0, limit) : list;
}

export function newsSources(items: NewsItem[]): string[] {
  return [...new Set(items.map((i) => i.source))];
}
