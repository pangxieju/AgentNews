import { activityScore, FLOOR, growthPct } from './growth.js';
import type { Form, Metrics, OssBucket } from './schema.js';
export type ScoreMetricKey =
  | 'stars'
  | 'forks'
  | 'contributors'
  | 'installs'
  | 'ecosystem'
  | 'star_growth_30d'
  | 'activity';
export type Weights = Partial<Record<ScoreMetricKey, number>>;
const DEFAULT_WEIGHTS: Weights = {
  stars: 0.2,
  star_growth_30d: 0.25,
  activity: 0.15,
  installs: 0.2,
  contributors: 0.1,
  forks: 0.05,
};
const COMPRESS_KEYS = new Set<ScoreMetricKey>([
  'stars',
  'forks',
  'contributors',
  'installs',
]);
export function compress(x: number): number {
  return Math.log10(1 + Math.max(0, x));
}
export function percentileRank(values: number[]): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  return values.map((v) => {
    const lo = sorted.findIndex((s) => s >= v);
    const hi = sorted.findLastIndex((s) => s <= v);
    const midRank = (lo + hi) / 2; // 0-based，平局取中点
    return (midRank + 0.5) / n;
  });
}
export function normalizeGroup(items: { slug: string; value: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  if (items.length === 0) return out;
  const ranks = percentileRank(items.map((i) => i.value));
  items.forEach((item, i) => {
    out.set(item.slug, ranks[i] ?? 0);
  });
  return out;
}
const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
export function effectiveInstalls(m: Metrics): number | null {
  if (num(m.npm_weekly_dl) != null) return num(m.npm_weekly_dl);
  if (num(m.npm_monthly_dl) != null) return Math.round((num(m.npm_monthly_dl)! / 30) * 7);
  if (num(m.pypi_monthly_dl) != null) return Math.round((num(m.pypi_monthly_dl)! / 30) * 7);
  if (num(m.vscode_installs) != null) return num(m.vscode_installs);
  if (num(m.jetbrains_downloads) != null) return num(m.jetbrains_downloads);
  return null;
}
export type InstallsBasis = 'weekly_dl' | 'store_total' | null;
export function installsBasis(m: Metrics): InstallsBasis {
  if (num(m.npm_weekly_dl) != null || num(m.npm_monthly_dl) != null || num(m.pypi_monthly_dl) != null) {
    return 'weekly_dl';
  }
  if (num(m.vscode_installs) != null || num(m.jetbrains_downloads) != null) return 'store_total';
  return null;
}
type Scorable = {
  slug: string;
  form: Form;
  oss_bucket: OssBucket;
  metrics: Metrics;
  ref?: {
    prev?: Metrics;
    weekAgo?: Metrics;
    fourteenAgo?: Metrics;
    monthAgo?: Metrics;
  };
};
function valueFor(item: Scorable, key: ScoreMetricKey, now: Date): number | null {
  const m = item.metrics;
  switch (key) {
    case 'stars': return num(m.stars);
    case 'forks': return num(m.forks);
    case 'contributors': return num(m.contributors);
    case 'installs': return effectiveInstalls(m);
    case 'ecosystem': return num(m.discord_members);
    case 'star_growth_30d': {
      const g = growthPct(num(m.stars), num(item.ref?.monthAgo?.stars), FLOOR.month);
      return g;
    }
    case 'activity': {
      return activityScore(str(m.last_commit), str(m.last_release), now);
    }
  }
}
type ScoreResult = { slug: string; score: number }[];
export const roundScore = (s: number): number => Math.round(s);
export function percentileAgainst(value: number, ref: number[]): number {
  const n = ref.length;
  if (n === 0) return 0.5;
  const lo = 0.5 / n;
  const hi = (n - 0.5) / n;
  if (value <= ref[0]!) return lo;
  if (value >= ref[n - 1]!) return hi;
  let i = 0;
  while (i < n - 1 && ref[i + 1]! <= value) i++;
  const a = ref[i]!;
  const b = ref[i + 1]!;
  const frac = b > a ? (value - a) / (b - a) : 0;
  const p = (i + frac + 0.5) / n;
  return Math.min(hi, Math.max(lo, p));
}
function normalizedMetric(key: ScoreMetricKey, v: number, ref: number[]): number {
  if (key === 'activity') return Math.min(1, Math.max(0, v));
  return percentileAgainst(COMPRESS_KEYS.has(key) ? compress(v) : v, ref);
}
export type ScoreReference = Map<ScoreMetricKey, number[]>;
export function buildReference(
  items: Scorable[],
  weights: Weights = DEFAULT_WEIGHTS,
  now: Date = new Date(),
): ScoreReference {
  const ref: ScoreReference = new Map();
  for (const key of Object.keys(weights) as ScoreMetricKey[]) {
    if (!(weights[key] ?? 0)) continue;
    const vals: number[] = [];
    for (const it of items) {
      const v = valueFor(it, key, now);
      if (v != null && Number.isFinite(v)) vals.push(COMPRESS_KEYS.has(key) ? compress(v) : v);
    }
    ref.set(key, vals.sort((a, b) => a - b));
  }
  return ref;
}
export function scoreGroupAgainst(
  items: Scorable[],
  reference: ScoreReference,
  weights: Weights = DEFAULT_WEIGHTS,
  now: Date = new Date(),
): ScoreResult {
  if (items.length < 2) return items.map((i) => ({ slug: i.slug, score: 0 }));
  const keys = Object.keys(weights) as ScoreMetricKey[];
  const out: ScoreResult = [];
  for (const item of items) {
    let sum = 0;
    let wsum = 0;
    for (const key of keys) {
      const w = weights[key] ?? 0;
      if (!w) continue;
      const ref = reference.get(key);
      if (!ref || ref.length === 0) continue; // 该指标无参考分布 → 视为缺失（按比例重分配）
      const v = valueFor(item, key, now);
      if (v == null || !Number.isFinite(v)) continue;
      sum += w * normalizedMetric(key, v, ref);
      wsum += w;
    }
    const score = wsum > 0 ? (sum / wsum) * 100 : null;
    out.push({ slug: item.slug, score: score == null ? 0 : roundScore(score) });
  }
  return out;
}
export function scoreFromValues(
  values: Partial<Record<ScoreMetricKey, number | null>>,
  reference: ScoreReference,
  weights: Weights = DEFAULT_WEIGHTS,
): number {
  let sum = 0;
  let wsum = 0;
  for (const key of Object.keys(weights) as ScoreMetricKey[]) {
    const w = weights[key] ?? 0;
    if (!w) continue;
    const ref = reference.get(key);
    if (!ref || ref.length === 0) continue;
    const v = values[key];
    if (v == null || !Number.isFinite(v)) continue;
    sum += w * normalizedMetric(key, v, ref);
    wsum += w;
  }
  return wsum > 0 ? roundScore((sum / wsum) * 100) : 0;
}
export function buildReferenceFromValues(
  rows: Array<Partial<Record<ScoreMetricKey, number | null>>>,
  weights: Weights = DEFAULT_WEIGHTS,
): ScoreReference {
  const ref: ScoreReference = new Map();
  for (const key of Object.keys(weights) as ScoreMetricKey[]) {
    if (!(weights[key] ?? 0)) continue;
    const vals: number[] = [];
    for (const r of rows) {
      const v = r[key];
      if (v != null && Number.isFinite(v)) vals.push(COMPRESS_KEYS.has(key) ? compress(v) : v);
    }
    ref.set(key, vals.sort((a, b) => a - b));
  }
  return ref;
}
export function scoreGroup(
  items: Scorable[],
  weights: Weights = DEFAULT_WEIGHTS,
  now: Date = new Date(),
): ScoreResult {
  if (items.length < 2) return items.map((i) => ({ slug: i.slug, score: 0 }));
  return scoreGroupAgainst(items, buildReference(items, weights, now), weights, now);
}
export function rankWithTies(
  items: Array<{ slug: string; score: number | null }>,
): Map<string, number> {
  const ranked = items
    .filter((i): i is { slug: string; score: number } => i.score != null)
    .sort((a, b) => b.score - a.score);
  const out = new Map<string, number>();
  let prevScore: number | null = null;
  let prevRank = 0;
  ranked.forEach((it, i) => {
    if (prevScore != null && it.score === prevScore) {
      out.set(it.slug, prevRank);
    } else {
      prevRank = i + 1;
      prevScore = it.score;
      out.set(it.slug, prevRank);
    }
  });
  return out;
}
