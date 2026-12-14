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
  share: Record<OpenRouterWindow, number | null>;
  change: Record<OpenRouterWindow, number | null>;
};
export type OpenRouterMarket = {
  fetchedAt: number;
  windows: Record<OpenRouterWindow, OpenRouterAppUsage[]>;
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
