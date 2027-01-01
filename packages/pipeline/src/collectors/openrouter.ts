import type { Metrics } from '@agentnews/core';
import { num, numOrNull } from '../lib.js';

const ENDPOINT = 'https://openrouter.ai/api/frontend/v1/apps/marketplace/marketplace', TTL_MS = 30 * 60 * 1000, UA = 'AgentNewsBot/1.0 (+https://agentnews-c5h.pages.dev)';
type RankedItem = { app_id: number; total_tokens: string; total_requests: string; rank: number; change?: number | string | null; app: { id: number; title: string; slug: string | null; description?: string | null; origin_url: string | null; favicon_url?: string | null; categories?: string[] } };
type MarketPayload = { globalRankingMap?: { day?: RankedItem[]; week?: RankedItem[]; month?: RankedItem[] }; leaderboards?: Record<string, RankedItem[]> };
export type OpenRouterWindow = 'day' | 'week' | 'month';
export type OpenRouterAppUsage = { appId: number; title: string; slug: string | null; description: string | null; originUrl: string | null; faviconUrl: string | null; categories: string[]; tokens: Record<OpenRouterWindow, number>; requests: Record<OpenRouterWindow, number>; rank: Record<OpenRouterWindow, number | null>; share: Record<OpenRouterWindow, number | null>; change: Record<OpenRouterWindow, number | null> };
export type OpenRouterMarket = { fetchedAt: number; windows: Record<OpenRouterWindow, OpenRouterAppUsage[]>; totals: Record<OpenRouterWindow, number>; bySlug: Map<string, OpenRouterAppUsage>; byId: Map<string, OpenRouterAppUsage> };
let cache: OpenRouterMarket | null = null;
const WINDOWS: OpenRouterWindow[] = ['day', 'week', 'month'];
const winRecord = <T>(make: () => T, copy?: (win: OpenRouterWindow) => T) => Object.fromEntries(WINDOWS.map((w) => [w, copy ? copy(w) : make()])) as Record<OpenRouterWindow, T>;
export async function loadOpenRouterMarket(): Promise<OpenRouterMarket> {
  if (cache && Date.now() - cache.fetchedAt < TTL_MS) return cache;
  const res = await fetch(ENDPOINT, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`openrouter: ${res.status}`);
  const map = ((await res.json()) as { data?: MarketPayload }).data?.globalRankingMap ?? {}, rows = winRecord<RankedItem[]>(() => [], (w) => map[w] ?? []);
  if (rows.month.length === 0) throw new Error('openrouter: empty ranking');
  const merged = new Map<number, OpenRouterAppUsage>();
  const seed = (it: RankedItem): OpenRouterAppUsage => {
    const existing = merged.get(it.app_id); if (existing) return existing;
    const app: OpenRouterAppUsage = { appId: it.app_id, title: it.app?.title ?? '', slug: it.app?.slug ?? null, description: it.app?.description ?? null, originUrl: it.app?.origin_url ?? null, faviconUrl: it.app?.favicon_url ?? null, categories: it.app?.categories ?? [], tokens: winRecord(() => 0), requests: winRecord(() => 0), rank: winRecord<number | null>(() => null), share: winRecord<number | null>(() => null), change: winRecord<number | null>(() => null) };
    merged.set(it.app_id, app); return app;
  };
  for (const win of WINDOWS) for (const it of rows[win]) {
    const app = seed(it); app.tokens[win] = num(it.total_tokens); app.requests[win] = num(it.total_requests); app.rank[win] = it.rank ?? null; app.change[win] = numOrNull(it.change);
    if (!app.categories.length && it.app?.categories?.length) app.categories = it.app.categories;
    if (!app.slug && it.app?.slug) app.slug = it.app.slug;
  }
  const totals = winRecord(() => 0), byWindow = winRecord<OpenRouterAppUsage[]>(() => [], (w) => rows[w].map((it) => seed(it)));
  for (const win of WINDOWS) { for (const app of byWindow[win]) totals[win] += app.tokens[win]; for (const app of byWindow[win]) app.share[win] = totals[win] > 0 ? app.tokens[win] / totals[win] : null; }
  const bySlug = new Map<string, OpenRouterAppUsage>(), byId = new Map<string, OpenRouterAppUsage>();
  for (const app of merged.values()) { byId.set(String(app.appId), app); if (app.slug) bySlug.set(app.slug, app); }
  cache = { fetchedAt: Date.now(), windows: winRecord<OpenRouterAppUsage[]>(() => [], (w) => [...byWindow[w]].sort((a, b) => (a.rank[w] ?? 9999) - (b.rank[w] ?? 9999))), totals, bySlug, byId };
  return cache;
}
export async function collectOpenRouter(identifier: string): Promise<Partial<Metrics> | null> {
  const { bySlug, byId } = await loadOpenRouterMarket(), hit = bySlug.get(identifier) ?? byId.get(identifier);
  if (!hit) return null;
  const out: Partial<Metrics> = { openrouter_category: hit.categories[0] ?? null };
  for (const w of WINDOWS) { out[`openrouter_tokens_${w}`] = hit.tokens[w]; out[`openrouter_requests_${w}`] = hit.requests[w]; out[`openrouter_rank_${w}`] = hit.rank[w]; }
  return out;
}
