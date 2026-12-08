/**
 * OpenRouter 模型用量榜（https://openrouter.ai/rankings）
 *
 * 与「应用榜」互补：应用榜回答「哪个 agent 在被用」，模型榜回答
 * 「这些 agent 在烧哪些模型」。两者都不进综合分。
 *
 * 接口：
 * - /api/frontend/v1/public/stats/rankings/models?view=day|week|month
 * - /api/v1/models（模型元信息：名称、上下文、价格、是否开源权重）
 *
 * 口径：
 * - 只统计经 OpenRouter 转发的 token；
 * - token = prompt + completion（优先官方 rankingMetricValue）；
 * - 按 model_permaslug 聚合 variant，再排名；
 * - share 的分母是该窗口全部返回模型的 token 总量。
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { syncModelIcons } from '../model-icons.js';

const RANK_ENDPOINT = 'https://openrouter.ai/api/frontend/v1/public/stats/rankings/models';
const CATALOG_ENDPOINT = 'https://openrouter.ai/api/v1/models';
const TTL_MS = 30 * 60 * 1000;
const TOP_N = 25;

export type ModelWindow = 'day' | 'week' | 'month';

type RankRow = {
  date?: string;
  model_permaslug: string;
  variant?: string;
  total_completion_tokens?: number;
  total_prompt_tokens?: number;
  total_native_tokens_reasoning?: number;
  count?: number;
  rankingMetricValue?: number;
  change?: number | null;
};

type CatalogModel = {
  id: string;
  canonical_slug?: string;
  name?: string;
  short_name?: string;
  author?: string;
  author_display_name?: string;
  context_length?: number;
  is_open_weight?: boolean;
  architecture?: { output_modalities?: string[]; input_modalities?: string[]; modality?: string };
  pricing?: { prompt?: string; completion?: string };
};

export type ModelUsage = {
  rank: number;
  id: string;
  name: string;
  /** 变体标记（batch / TEE / free 等），无则为 null */
  variantTag: string | null;
  author: string;
  authorName: string;
  tokens: number;
  requests: number;
  share: number;
  change: number | null;
  contextLength: number | null;
  /** USD / 1M tokens，null = 未知 */
  promptPrice: number | null;
  completionPrice: number | null;
  openWeight: boolean | null;
};

export type AuthorUsage = {
  author: string;
  name: string;
  tokens: number;
  share: number;
  models: number;
};

export type ModelSnapshot = {
  generated_at: string;
  source: { name: string; url: string; note: string };
  windows: Record<
    ModelWindow,
    { total_tokens: number; count: number; top: ModelUsage[] }
  >;
  authors: Record<ModelWindow, AuthorUsage[]>;
};

export type OpenRouterModels = {
  fetchedAt: number;
  windows: Record<ModelWindow, { total_tokens: number; count: number; top: ModelUsage[] }>;
  authors: Record<ModelWindow, AuthorUsage[]>;
};

let cache: OpenRouterModels | null = null;

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};

const numOrNull = (v: unknown): number | null => {
  if (v == null) return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

const AUTHOR_LABELS: Record<string, string> = {
  'z-ai': 'Z.ai',
  moonshotai: 'Moonshot AI',
  'x-ai': 'xAI',
  mistralai: 'Mistral',
  'meta-llama': 'Meta',
  'thinkingmachines': 'Thinking Machines',
  'inclusionai': 'Inclusion AI',
  stepfun: 'StepFun',
  'bytedance-seed': 'ByteDance',
  nvidia: 'NVIDIA',
  amazon: 'Amazon',
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  deepseek: 'DeepSeek',
  qwen: 'Qwen',
  minimax: 'MiniMax',
  tencent: 'Tencent',
  kt: 'KT',
  upstage: 'Upstage',
  cohere: 'Cohere',
  liquid: 'Liquid AI',
  recursive: 'Recursive',
  reflection: 'Reflection',
  stealth: 'Stealth',
  openrouter: 'OpenRouter',
  particle: 'Particle AI',
  perplexity: 'Perplexity',
  scaledown: 'ScaleDown',
  sao10k: 'Sao10K',
  baidu: 'Baidu',
  'baai': 'BAAI',
  voyageai: 'Voyage AI',
  elevenlabs: 'ElevenLabs',
  fish: 'Fish Audio',
  heygen: 'HeyGen',
};

const authorName = (slug: string): string =>
  AUTHOR_LABELS[slug] ?? slug.replace(/[-_]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'User-Agent': 'AgentNewsBot/1.0 (+https://agentnews-c5h.pages.dev)',
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`openrouter-models: ${res.status} ${url}`);
  return (await res.json()) as T;
}

/** 拉取并索引模型榜（4 个请求，进程内缓存 30 分钟） */
export async function loadOpenRouterModels(): Promise<OpenRouterModels> {
  if (cache && Date.now() - cache.fetchedAt < TTL_MS) return cache;

  const [day, week, month, catalog] = await Promise.all([
    fetchJson<{ data?: RankRow[] }>(`${RANK_ENDPOINT}?view=day`),
    fetchJson<{ data?: RankRow[] }>(`${RANK_ENDPOINT}?view=week`),
    fetchJson<{ data?: RankRow[] }>(`${RANK_ENDPOINT}?view=month`),
    fetchJson<{ data?: CatalogModel[] }>(CATALOG_ENDPOINT),
  ]);

  const metaById = new Map<string, CatalogModel>();
  for (const m of catalog.data ?? []) {
    metaById.set(m.id, m);
    if (m.canonical_slug) metaById.set(m.canonical_slug, m);
  }

  const aggregate = (rows: RankRow[]) => {
    const map = new Map<
      string,
      { id: string; tokens: number; requests: number; variants: Set<string>; change: number | null }
    >();
    for (const r of rows) {
      const id = r.model_permaslug;
      if (!id) continue;
      const meta = metaById.get(id);
      // 只保留文本输出模型（剔除 embedding / rerank / 图像等）
      const outputs = meta?.architecture?.output_modalities;
      if (outputs && outputs.length > 0 && !outputs.includes('text')) continue;
      const tokens =
        num(r.rankingMetricValue) ||
        num(r.total_prompt_tokens) + num(r.total_completion_tokens);
      if (tokens <= 0) continue;
      const cur = map.get(id) ?? {
        id,
        tokens: 0,
        requests: 0,
        variants: new Set<string>(),
        change: null,
      };
      cur.tokens += tokens;
      cur.requests += num(r.count);
      if (r.variant) cur.variants.add(r.variant);
      cur.change = numOrNull(r.change) ?? cur.change;
      map.set(id, cur);
    }
    return map;
  };

  const buildWindow = (
    map: Map<string, { id: string; tokens: number; requests: number; variants: Set<string>; change: number | null }>,
  ) => {
    const all = [...map.values()].sort((a, b) => b.tokens - a.tokens);
    const total = all.reduce((s, x) => s + x.tokens, 0);
    const top: ModelUsage[] = all.slice(0, TOP_N).map((x, i) => {
      const meta = metaById.get(x.id);
      const author = meta?.author ?? x.id.split('/')[0] ?? 'unknown';
      const rawName = (meta?.short_name ?? meta?.name ?? x.id).replace(/^[^:]+:\s*/, '');
      const variantMatch = rawName.match(/\s*\((batch|TEE|free|thinking|online|fast)\)\s*$/i);
      const variantTag = variantMatch ? variantMatch[1]! : null;
      const name = variantMatch ? rawName.slice(0, variantMatch.index).trim() : rawName;
      return {
        rank: i + 1,
        id: x.id,
        name,
        variantTag,
        author,
        authorName: meta?.author_display_name ?? authorName(author),
        tokens: x.tokens,
        requests: x.requests,
        share: total > 0 ? x.tokens / total : 0,
        change: x.change,
        contextLength: meta?.context_length ?? null,
        promptPrice: meta?.pricing?.prompt ? num(meta.pricing.prompt) * 1_000_000 : null,
        completionPrice: meta?.pricing?.completion
          ? num(meta.pricing.completion) * 1_000_000
          : null,
        openWeight: typeof meta?.is_open_weight === 'boolean' ? meta.is_open_weight : null,
      };
    });

    const authorMap = new Map<string, { author: string; tokens: number; models: Set<string> }>();
    for (const x of all) {
      const meta = metaById.get(x.id);
      const author = meta?.author ?? x.id.split('/')[0] ?? 'unknown';
      const cur = authorMap.get(author) ?? { author, tokens: 0, models: new Set<string>() };
      cur.tokens += x.tokens;
      cur.models.add(x.id);
      authorMap.set(author, cur);
    }
    const authors: AuthorUsage[] = [...authorMap.values()]
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 10)
      .map((a) => ({
        author: a.author,
        name: authorName(a.author),
        tokens: a.tokens,
        share: total > 0 ? a.tokens / total : 0,
        models: a.models.size,
      }));

    return {
      window: {
        total_tokens: total,
        count: all.length,
        top,
      },
      authors,
    };
  };

  const maps = {
    day: aggregate(day.data ?? []),
    week: aggregate(week.data ?? []),
    month: aggregate(month.data ?? []),
  };
  const built = {
    day: buildWindow(maps.day),
    week: buildWindow(maps.week),
    month: buildWindow(maps.month),
  };

  cache = {
    fetchedAt: Date.now(),
    windows: {
      day: built.day.window,
      week: built.week.window,
      month: built.month.window,
    },
    authors: {
      day: built.day.authors,
      week: built.week.authors,
      month: built.month.authors,
    },
  };
  return cache;
}

/** 构建可落盘的模型快照 */
export async function buildModelSnapshot(date: string): Promise<ModelSnapshot> {
  const models = await loadOpenRouterModels();
  return {
    generated_at: date,
    source: {
      name: 'OpenRouter',
      url: 'https://openrouter.ai/rankings',
      note: 'Only traffic routed through OpenRouter. Token = prompt + completion. Shares use all returned models as denominator.',
    },
    windows: models.windows,
    authors: models.authors,
  };
}

/** 写当日模型快照（幂等） */
export async function writeModelSnapshot(
  dir: string,
  date: string,
): Promise<{ path: string; snapshot: ModelSnapshot }> {
  const snapshot = await buildModelSnapshot(date);
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${date}.json`);
  await writeFile(path, JSON.stringify(snapshot, null, 2));

  // 模型厂商图标：只补缺；失败不阻断快照落盘
  try {
    const authors = new Set<string>();
    for (const list of Object.values(snapshot.authors)) for (const a of list) authors.add(a.author);
    for (const w of Object.values(snapshot.windows)) for (const m of w.top) authors.add(m.author);
    const r = await syncModelIcons([...authors]);
    if (r.fetched) console.log(`[model-icons] 新增 ${r.fetched} 个厂商图标`);
  } catch (e) {
    console.warn(`[model-icons] 跳过：${e instanceof Error ? e.message : e}`);
  }

  return { path, snapshot };
}
