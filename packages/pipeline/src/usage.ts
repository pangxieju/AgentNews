import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Agent, Form, OssBucket } from '@agentnews/core';
import { loadOpenRouterMarket, type OpenRouterAppUsage, type OpenRouterWindow } from './collectors/openrouter.js';

const WINDOWS: OpenRouterWindow[] = ['day', 'week', 'month'];
export type UsageApp = {
  rank: number | null;
  appId: number;
  slug: string | null;
  title: string;
  categories: string[];
  tokens: number;
  requests: number;
  share: number | null;
  change: number | null;
};
export type UsageAgent = {
  slug: string;
  name: string;
  form: Form;
  oss_bucket: OssBucket;
  appId: number;
  appSlug: string | null;
  title: string;
  categories: string[];
  tokens: Record<OpenRouterWindow, number>;
  requests: Record<OpenRouterWindow, number>;
  rank: Record<OpenRouterWindow, number | null>;
  share: Record<OpenRouterWindow, number | null>;
};
export type UsageSnapshot = {
  generated_at: string;
  source: {
    name: string;
    url: string;
    note: string;
  };
  windows: Record<
    OpenRouterWindow,
    {
      total_tokens: number;
      count: number;
      top: UsageApp[];
    }
  >;
  agents: Record<string, UsageAgent>;
};
const TOP_N = 20;
const toApp = (a: OpenRouterAppUsage, win: OpenRouterWindow): UsageApp => ({
  rank: a.rank[win],
  appId: a.appId,
  slug: a.slug,
  title: a.title,
  categories: a.categories,
  tokens: a.tokens[win],
  requests: a.requests[win],
  share: a.share[win],
  change: a.change[win],
});
export async function buildUsageSnapshot(
  agents: Agent[],
  date: string,
): Promise<UsageSnapshot> {
  const market = await loadOpenRouterMarket();
  const windows = {} as UsageSnapshot['windows'];
  for (const win of WINDOWS) {
    const list = market.windows[win].slice(0, TOP_N).map((a) => toApp(a, win));
    windows[win] = {
      total_tokens: market.totals[win],
      count: market.windows[win].length,
      top: list,
    };
  }
  const catalog: Record<string, UsageAgent> = {};
  for (const agent of agents) {
    const src = agent.sources.find((s) => s.kind === 'openrouter');
    if (!src) continue;
    const hit = market.bySlug.get(src.identifier) ?? market.byId.get(src.identifier);
    if (!hit) continue;
    const hasUsage = hit.tokens.day > 0 || hit.tokens.week > 0 || hit.tokens.month > 0;
    if (!hasUsage) continue;
    catalog[agent.slug] = {
      slug: agent.slug,
      name: agent.name,
      form: agent.form,
      oss_bucket: agent.oss_bucket,
      appId: hit.appId,
      appSlug: hit.slug,
      title: hit.title,
      categories: hit.categories,
      tokens: hit.tokens,
      requests: hit.requests,
      rank: hit.rank,
      share: hit.share,
    };
  }
  return {
    generated_at: date,
    source: {
      name: 'OpenRouter',
      url: 'https://openrouter.ai/rankings',
      note: 'Only traffic routed through OpenRouter. BYOK / direct provider traffic is not included. Shares are within the top list, not the whole market.',
    },
    windows,
    agents: catalog,
  };
}
export async function writeUsageSnapshot(
  dir: string,
  date: string,
  agents: Agent[],
): Promise<{ path: string; snapshot: UsageSnapshot }> {
  const snapshot = await buildUsageSnapshot(agents, date);
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${date}.json`);
  const text = JSON.stringify(snapshot, null, 2);
  await writeFile(path, text);
  return { path, snapshot };
}
