import { activityScore, FLOOR, growthPct } from './growth.js';
import type { Form, Metrics, OssBucket } from './schema.js';
export type ScoreMetricKey = 'stars' | 'forks' | 'contributors' | 'installs' | 'ecosystem' | 'star_growth_30d' | 'activity';
export type Weights = Partial<Record<ScoreMetricKey, number>>;
const DEFAULT_WEIGHTS: Weights = { stars: 0.2, star_growth_30d: 0.25, activity: 0.15, installs: 0.2, contributors: 0.1, forks: 0.05 };
const COMPRESS_KEYS = new Set<ScoreMetricKey>(['stars', 'forks', 'contributors', 'installs']);
export function compress(x: number): number { return Math.log10(1 + Math.max(0, x)); }
export function percentileRank(values: number[]): number[] {
  if (!values.length) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const n = sorted.length;
  return values.map((v) => ((sorted.findIndex((s) => s >= v) + sorted.findLastIndex((s) => s <= v)) / 2 + 0.5) / n);
}
export function normalizeGroup(items: { slug: string; value: number }[]): Map<string, number> {
  const out = new Map<string, number>();
  if (!items.length) return out;
  const ranks = percentileRank(items.map((i) => i.value));
  items.forEach((item, i) => { out.set(item.slug, ranks[i] ?? 0); });
  return out;
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
export function effectiveInstalls(m: Metrics): number | null {
  const weekly = num(m.npm_weekly_dl);
  if (weekly != null) return weekly;
  const npmMonthly = num(m.npm_monthly_dl);
  if (npmMonthly != null) return Math.round((npmMonthly / 30) * 7);
  const pypiMonthly = num(m.pypi_monthly_dl);
  if (pypiMonthly != null) return Math.round((pypiMonthly / 30) * 7);
  return num(m.vscode_installs) ?? num(m.jetbrains_downloads);
}
export type InstallsBasis = 'weekly_dl' | 'store_total' | null;
export function installsBasis(m: Metrics): InstallsBasis {
  if (num(m.npm_weekly_dl) != null || num(m.npm_monthly_dl) != null || num(m.pypi_monthly_dl) != null) return 'weekly_dl';
  return num(m.vscode_installs) != null || num(m.jetbrains_downloads) != null ? 'store_total' : null;
}
type Scorable = { slug: string; form: Form; oss_bucket: OssBucket; metrics: Metrics; ref?: { prev?: Metrics; weekAgo?: Metrics; fourteenAgo?: Metrics; monthAgo?: Metrics } };
function valueFor(item: Scorable, key: ScoreMetricKey, now: Date): number | null {
  const m = item.metrics;
  switch (key) {
    case 'stars': return num(m.stars); case 'forks': return num(m.forks); case 'contributors': return num(m.contributors);
    case 'installs': return effectiveInstalls(m); case 'ecosystem': return num(m.discord_members);
    case 'star_growth_30d': return growthPct(num(m.stars), num(item.ref?.monthAgo?.stars), FLOOR.month);
    case 'activity': return activityScore(str(m.last_commit), str(m.last_release), now);
  }
}
type ScoreResult = { slug: string; score: number }[];
export const roundScore = (s: number): number => Math.round(s);
export function percentileAgainst(value: number, ref: number[]): number {
  const n = ref.length;
  if (!n) return 0.5;
  const lo = 0.5 / n;
  const hi = (n - 0.5) / n;
  if (value <= ref[0]!) return lo;
  if (value >= ref[n - 1]!) return hi;
  let i = 0;
  while (i < n - 1 && ref[i + 1]! <= value) i++;
  const a = ref[i]!, b = ref[i + 1]!;
  const p = (i + (b > a ? (value - a) / (b - a) : 0) + 0.5) / n;
  return Math.min(hi, Math.max(lo, p));
}
function normalizedMetric(key: ScoreMetricKey, v: number, ref: number[]): number {
  return key === 'activity' ? Math.min(1, Math.max(0, v)) : percentileAgainst(COMPRESS_KEYS.has(key) ? compress(v) : v, ref);
}
export type ScoreReference = Map<ScoreMetricKey, number[]>;
function refFromValues(weights: Weights, valuesFor: (key: ScoreMetricKey) => Array<number | null | undefined>): ScoreReference {
  const ref: ScoreReference = new Map();
  for (const key of Object.keys(weights) as ScoreMetricKey[]) {
    if (!(weights[key] ?? 0)) continue;
    const vals: number[] = [];
    for (const v of valuesFor(key)) if (v != null && Number.isFinite(v)) vals.push(COMPRESS_KEYS.has(key) ? compress(v) : v);
    ref.set(key, vals.sort((a, b) => a - b));
  }
  return ref;
}
export function buildReference(items: Scorable[], weights: Weights = DEFAULT_WEIGHTS, now: Date = new Date()): ScoreReference {
  return refFromValues(weights, (key) => items.map((it) => valueFor(it, key, now)));
}
export function buildReferenceFromValues(rows: Array<Partial<Record<ScoreMetricKey, number | null>>>, weights: Weights = DEFAULT_WEIGHTS): ScoreReference {
  return refFromValues(weights, (key) => rows.map((r) => r[key]));
}
function composite(get: (key: ScoreMetricKey) => number | null | undefined, reference: ScoreReference, weights: Weights): number {
  let sum = 0, wsum = 0;
  for (const key of Object.keys(weights) as ScoreMetricKey[]) {
    const w = weights[key] ?? 0, ref = reference.get(key);
    if (!w || !ref?.length) continue;
    const v = get(key);
    if (v == null || !Number.isFinite(v)) continue;
    sum += w * normalizedMetric(key, v, ref);
    wsum += w;
  }
  return wsum > 0 ? roundScore((sum / wsum) * 100) : 0;
}
export function scoreGroupAgainst(items: Scorable[], reference: ScoreReference, weights: Weights = DEFAULT_WEIGHTS, now: Date = new Date()): ScoreResult {
  if (items.length < 2) return items.map((i) => ({ slug: i.slug, score: 0 }));
  return items.map((item) => ({ slug: item.slug, score: composite((key) => valueFor(item, key, now), reference, weights) }));
}
export function scoreFromValues(values: Partial<Record<ScoreMetricKey, number | null>>, reference: ScoreReference, weights: Weights = DEFAULT_WEIGHTS): number {
  return composite((key) => values[key], reference, weights);
}
export function scoreGroup(items: Scorable[], weights: Weights = DEFAULT_WEIGHTS, now: Date = new Date()): ScoreResult {
  if (items.length < 2) return items.map((i) => ({ slug: i.slug, score: 0 }));
  return scoreGroupAgainst(items, buildReference(items, weights, now), weights, now);
}
export function rankWithTies(items: Array<{ slug: string; score: number | null }>): Map<string, number> {
  const ranked = items.filter((i): i is { slug: string; score: number } => i.score != null).sort((a, b) => b.score - a.score);
  const out = new Map<string, number>();
  let prevScore: number | null = null, prevRank = 0;
  ranked.forEach((it, i) => {
    if (prevScore != null && it.score === prevScore) out.set(it.slug, prevRank);
    else { prevRank = i + 1; prevScore = it.score; out.set(it.slug, prevRank); }
  });
  return out;
}
