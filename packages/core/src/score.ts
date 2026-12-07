import { activityScore, FLOOR, growthPct } from './growth.js';
import type { Form, Metrics, OssBucket } from './schema.js';

/**
 * 综合分算法（PRD §5.3 / §5.2）
 * log 压缩 → 组内（同 form）分位数归一 → 缺失权重重分配 → 加权求和
 *
 * 参与打分的指标分为两类：
 * - 原始量（stars/forks/contributors/installs/ecosystem）：log 压缩后归一
 * - 派生量（star_growth_30d/activity）：本身已是有界量，直接归一或直接用
 */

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
// 注：`ecosystem`（Discord 成员数）尚无采集器写入，不参与权重；
// 缺失指标会自动按可得权重归一（scoreGroup 里的 wsum），所以不写死 100%。

/** 量级跨度大的原始量需要 log 压缩；有界派生量不压缩 */
const COMPRESS_KEYS = new Set<ScoreMetricKey>([
  'stars',
  'forks',
  'contributors',
  'installs',
]);

/** log 压缩：抑制数量级差距（800 star 与 200k star 不可线性比较） */
export function compress(x: number): number {
  return Math.log10(1 + Math.max(0, x));
}

/**
 * 组内分位数排名 ∈ (0,1)，使用「秩中点平滑」：
 *   (midRank + 0.5) / n
 * 为什么不平滑成 lo/(n-1)（即最小=0、最大=1）：
 * 小组（n=3）时会退化成 {0, 0.5, 1}，星数最少的项目直接拿 0 分，
 * 看起来像 bug。平滑后得到 {0.167, 0.5, 0.833}，保留相对顺序且不极端。
 *
 * 注意：本函数用「当日 cohort」做分母，cohort 增删会让同一项目分数漂移。
 * 生产打分请改用 `buildReference` + `scoreGroupAgainst`（固定参考分布）。
 */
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

/** 安装量：取最佳可得渠道（周下载优先，其次月/4，商店 install 兜底） */
export function effectiveInstalls(m: Metrics): number | null {
  if (num(m.npm_weekly_dl) != null) return num(m.npm_weekly_dl);
  if (num(m.npm_monthly_dl) != null) return Math.round((num(m.npm_monthly_dl)! / 30) * 7);
  if (num(m.pypi_monthly_dl) != null) return Math.round((num(m.pypi_monthly_dl)! / 30) * 7);
  if (num(m.vscode_installs) != null) return num(m.vscode_installs);
  if (num(m.jetbrains_downloads) != null) return num(m.jetbrains_downloads);
  return null;
}

/**
 * 安装量口径：周下载流（npm/PyPI）与商店累计安装（VS Code / JetBrains）
 * 不是同一个单位，图表与分母都不能直接相加 —— 行内必须带上 basis。
 */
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
  /** 参考历史值：t-7 / t-30（由 pipeline 从历史快照解析） */
  ref?: {
    prev?: Metrics;
    weekAgo?: Metrics;
    fourteenAgo?: Metrics;
    monthAgo?: Metrics;
  };
};

/** 取某项指标的分值（未压缩的原始语义），派生量在此计算 */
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

/** 分数取整：去掉 0.1 的假精度（76.3 与 76.4 的差别在热度分上没有意义） */
export const roundScore = (s: number): number => Math.round(s);

/**
 * 相对「固定参考分布」的分位：值落在参考集的什么位置 ∈ (0,1)。
 * 越界（比参考集最大值还大 / 最小值还小）夹到端点内，避免出现 0 / 100。
 * 用固定参考而不是当日 cohort，是让同一项目的分数不随「今天新增了谁」而漂移。
 */
export function percentileAgainst(value: number, ref: number[]): number {
  const n = ref.length;
  if (n === 0) return 0.5;
  const lo = 0.5 / n;
  const hi = (n - 0.5) / n;
  if (value <= ref[0]!) return lo;
  if (value >= ref[n - 1]!) return hi;
  // 线性插值：小样本组也不至于因为跨一个名次就跳 0.1
  let i = 0;
  while (i < n - 1 && ref[i + 1]! <= value) i++;
  const a = ref[i]!;
  const b = ref[i + 1]!;
  const frac = b > a ? (value - a) / (b - a) : 0;
  const p = (i + frac + 0.5) / n;
  return Math.min(hi, Math.max(lo, p));
}

/**
 * 某个指标归一化到 [0,1]。
 * activity 本身已有界 [0,1] 且绝大多数集中在 0.9~1.0，
 * 再做「组内分位」会把 0.98→1.00 的微小变化放大成名次跳变（小样本组尤甚），
 * 因此 activity 直接用数值，不做分位。其余指标仍相对参考分布取分位。
 */
function normalizedMetric(key: ScoreMetricKey, v: number, ref: number[]): number {
  if (key === 'activity') return Math.min(1, Math.max(0, v));
  return percentileAgainst(COMPRESS_KEYS.has(key) ? compress(v) : v, ref);
}

/** 固定参考分布：metric → 升序（已压缩）值数组 */
export type ScoreReference = Map<ScoreMetricKey, number[]>;

/** 用一组 items 构建参考分布（作为「冻结的分母」） */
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

/**
 * 对固定参考分布打分，score ∈ [0,100]。
 * 分母固定 → 新收录进来不会压低老项目；采集到新数据只在「自己那一格」里升/降。
 */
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

/**
 * 直接用「指标值」打分（不依赖原始 Metrics 字段推导）。
 * 用于离线重算：score 文件里已经存了 stars/forks/contributors/installs/activity，直接拿来重算即可。
 */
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

/** 用一组「指标值」构建参考分布（配合 scoreFromValues 使用） */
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

/**
 * 对一个组（同 form）打分，score ∈ [0,100]。
 * 兼容旧调用：用当日 cohort 自建参考（等价于旧的分位数行为）。
 * 生产打分应显式传入固定参考，用 `scoreGroupAgainst`。
 * 组内 < 2 项 → 全 0（无法算分位数，调用方应把该组并入「无分」处理）。
 */
export function scoreGroup(
  items: Scorable[],
  weights: Weights = DEFAULT_WEIGHTS,
  now: Date = new Date(),
): ScoreResult {
  if (items.length < 2) return items.map((i) => ({ slug: i.slug, score: 0 }));
  return scoreGroupAgainst(items, buildReference(items, weights, now), weights, now);
}

/**
 * 竞赛排名（1,1,3…）：同分并列同名次，不给「假名次」。
 * 传入同一命名空间（同 form × 同开闭源）的条目。
 */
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
