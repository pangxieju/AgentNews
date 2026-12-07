/**
 * OpenRouter 应用榜单（https://openrouter.ai/apps · /rankings）
 *
 * 为什么值得采：
 * - 这是目前唯一公开的「按真实调用量」排的 AI 应用榜，口径是我们缺的
 *   （star / 下载量都是「装了多少」，token 用量是「真的在用多少」）
 * - 同一份榜单里有日 / 周 / 月三个窗口，能算增速，且天然跨生态可比
 *
 * 口径限制（必须记在页面上，否则会误导）：
 * - 只覆盖「通过 OpenRouter 转发请求」的流量，自带 key / 直连厂商的用量不计入
 * - 所以它是「relative usage within OpenRouter」，不是全网份额
 * - globalRankingMap 只返回 Top 200；页面上的 share 是「Top 200 内份额」，不是全站份额
 *
 * 接口：https://openrouter.ai/api/frontend/v1/apps/marketplace/marketplace
 * 一次请求返回全部榜单（popular / trending / leaderboards / globalRankingMap），
 * 所以进程内缓存一份，进程内所有 agent / 页面导出都不重复拉。
 */
import type { Metrics } from '@agentnews/core';

const ENDPOINT = 'https://openrouter.ai/api/frontend/v1/apps/marketplace/marketplace';
const TTL_MS = 30 * 60 * 1000;

type RankedItem = {
  app_id: number;
  total_tokens: string;
  total_requests: string;
  rank: number;
  change?: number | string | null;
  app: {
    id: number;
    title: string;
    slug: string | null;
    description?: string | null;
    origin_url: string | null;
    favicon_url?: string | null;
    categories?: string[];
  };
};

type MarketPayload = {
  globalRankingMap?: { day?: RankedItem[]; week?: RankedItem[]; month?: RankedItem[] };
  leaderboards?: Record<string, RankedItem[]>;
};

export type OpenRouterWindow = 'day' | 'week' | 'month';

export type OpenRouterAppUsage = {
  appId: number;
  title: string;
  slug: string | null;
  description: string | null;
  originUrl: string | null;
  faviconUrl: string | null;
  categories: string[];
  tokens: Record<OpenRouterWindow, number>;
  requests: Record<OpenRouterWindow, number>;
  rank: Record<OpenRouterWindow, number | null>;
  /** 在 Top 200 内的 token 份额（0~1）；不在榜内有值的窗口为 null */
  share: Record<OpenRouterWindow, number | null>;
  /** 官方给出的窗口环比（有则用，没有为 null） */
  change: Record<OpenRouterWindow, number | null>;
};

export type OpenRouterMarket = {
  fetchedAt: number;
  /** Top 200（按 window），已带 share，降序 */
  windows: Record<OpenRouterWindow, OpenRouterAppUsage[]>;
  /** Top 200 token 总量（份额分母） */
  totals: Record<OpenRouterWindow, number>;
  bySlug: Map<string, OpenRouterAppUsage>;
  byId: Map<string, OpenRouterAppUsage>;
};

let cache: OpenRouterMarket | null = null;

const toNum = (s: string | number | undefined | null): number => {
  const n = typeof s === 'number' ? s : Number(s);
  return Number.isFinite(n) ? n : 0;
};

const numOrNull = (s: string | number | undefined | null): number | null => {
  if (s == null) return null;
  const n = typeof s === 'number' ? s : Number(s);
  return Number.isFinite(n) ? n : null;
};

/** 拉取并索引榜单（进程内缓存 30 分钟） */
export async function loadOpenRouterMarket(): Promise<OpenRouterMarket> {
  if (cache && Date.now() - cache.fetchedAt < TTL_MS) return cache;

  const res = await fetch(ENDPOINT, {
    headers: {
      'User-Agent': 'AgentNewsBot/1.0 (+https://agentnews-c5h.pages.dev)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) throw new Error(`openrouter: ${res.status}`);
  const payload = (await res.json()) as { data?: MarketPayload };
  const map = payload.data?.globalRankingMap ?? {};
  const day = map.day ?? [];
  const week = map.week ?? [];
  const month = map.month ?? [];
  if (month.length === 0) throw new Error('openrouter: empty ranking');

  // 同一 app 可能带多个分类；先按 app_id 合并三个窗口
  const merged = new Map<number, OpenRouterAppUsage>();
  const seed = (it: RankedItem): OpenRouterAppUsage => {
    const existing = merged.get(it.app_id);
    if (existing) return existing;
    const app: OpenRouterAppUsage = {
      appId: it.app_id,
      title: it.app?.title ?? '',
      slug: it.app?.slug ?? null,
      description: it.app?.description ?? null,
      originUrl: it.app?.origin_url ?? null,
      faviconUrl: it.app?.favicon_url ?? null,
      categories: it.app?.categories ?? [],
      tokens: { day: 0, week: 0, month: 0 },
      requests: { day: 0, week: 0, month: 0 },
      rank: { day: null, week: null, month: null },
      share: { day: null, week: null, month: null },
      change: { day: null, week: null, month: null },
    };
    merged.set(it.app_id, app);
    return app;
  };

  for (const [win, rows] of [
    ['day', day] as const,
    ['week', week] as const,
    ['month', month] as const,
  ]) {
    for (const it of rows) {
      const app = seed(it);
      app.tokens[win] = toNum(it.total_tokens);
      app.requests[win] = toNum(it.total_requests);
      app.rank[win] = it.rank ?? null;
      const change = numOrNull(it.change);
      app.change[win] = change == null ? null : change;
      // 分类以第一个有值的窗口为准（后续为空不覆盖）
      if (!app.categories.length && it.app?.categories?.length) app.categories = it.app.categories;
      if (!app.slug && it.app?.slug) app.slug = it.app.slug;
    }
  }

  const totals: Record<OpenRouterWindow, number> = { day: 0, week: 0, month: 0 };
  const byWindow: Record<OpenRouterWindow, OpenRouterAppUsage[]> = {
    day: day.map((it) => seed(it)),
    week: week.map((it) => seed(it)),
    month: month.map((it) => seed(it)),
  };
  for (const win of ['day', 'week', 'month'] as const) {
    for (const app of byWindow[win]) totals[win] += app.tokens[win];
    for (const app of byWindow[win]) {
      app.share[win] = totals[win] > 0 ? app.tokens[win] / totals[win] : null;
    }
  }

  const bySlug = new Map<string, OpenRouterAppUsage>();
  const byId = new Map<string, OpenRouterAppUsage>();
  for (const app of merged.values()) {
    byId.set(String(app.appId), app);
    if (app.slug) bySlug.set(app.slug, app);
  }

  cache = {
    fetchedAt: Date.now(),
    windows: {
      day: [...byWindow.day].sort((a, b) => (a.rank.day ?? 9999) - (b.rank.day ?? 9999)),
      week: [...byWindow.week].sort((a, b) => (a.rank.week ?? 9999) - (b.rank.week ?? 9999)),
      month: [...byWindow.month].sort((a, b) => (a.rank.month ?? 9999) - (b.rank.month ?? 9999)),
    },
    totals,
    bySlug,
    byId,
  };
  return cache;
}

/**
 * 查一个 agent 在 OpenRouter 榜单上的用量。
 * identifier 可以是 app slug（如 claude-code），也可以是数字 app_id。
 * 未收录 → 返回 null（不写任何指标，交由「缺失权重重分配」处理）。
 */
export async function collectOpenRouter(identifier: string): Promise<Partial<Metrics> | null> {
  const { bySlug, byId } = await loadOpenRouterMarket();
  const hit = bySlug.get(identifier) ?? byId.get(identifier);
  if (!hit) return null;
  return {
    openrouter_tokens_day: hit.tokens.day,
    openrouter_tokens_week: hit.tokens.week,
    openrouter_tokens_month: hit.tokens.month,
    openrouter_requests_day: hit.requests.day,
    openrouter_requests_week: hit.requests.week,
    openrouter_requests_month: hit.requests.month,
    openrouter_rank_day: hit.rank.day,
    openrouter_rank_week: hit.rank.week,
    openrouter_rank_month: hit.rank.month,
    openrouter_category: hit.categories[0] ?? null,
  };
}
