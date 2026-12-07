/**
 * 增量与增速（PRD §5.5）
 * - 增量榜（日/周/月）用绝对增量：谁在真正变大
 * - 综合分 / 趋势榜用相对增速 %：谁势头更好，FLOOR 抑制小基数暴涨
 */

/** 小基数抑制下限：低于此基准的增速不可信（如 5→50 star 是 900% 的抖动） */
export const FLOOR = { day: 50, week: 50, month: 200 } as const;

/** 绝对增量 */
export function absoluteDelta(
  now: number | null | undefined,
  then: number | null | undefined,
): number | null {
  if (now == null || then == null) return null;
  return now - then;
}

/** 相对增速 %；基准低于 FLOOR 或不可得 → null（不参与增速榜） */
export function growthPct(
  now: number | null | undefined,
  then: number | null | undefined,
  floor: number,
): number | null {
  if (now == null || then == null) return null;
  if (then < floor) return null;
  if (then <= 0) return null;
  return (now - then) / then;
}

/**
 * 按可信度优先级选增速窗口：30d > 14d > 7d。
 * 历史不足 30 天时，与其在页面上留一个「—」，不如后退到 14d / 7d 并明确标出窗口。
 * 返回的窗口即展示文案（如「14d 增速」），保证页面上的数字永远有口径。
 */
export type GrowthWindow = '30d' | '14d' | '7d';

export function growthWithWindow(opts: {
  now: number | null | undefined;
  d30: number | null | undefined;
  d14: number | null | undefined;
  d7: number | null | undefined;
  floors?: { month: number; week: number };
}): { pct: number | null; window: GrowthWindow | null } {
  const f = opts.floors ?? { month: FLOOR.month, week: FLOOR.week };
  if (opts.now == null) return { pct: null, window: null };
  const g30 = growthPct(opts.now, opts.d30, f.month);
  if (g30 != null) return { pct: g30, window: '30d' };
  const g14 = growthPct(opts.now, opts.d14, f.week);
  if (g14 != null) return { pct: g14, window: '14d' };
  const g7 = growthPct(opts.now, opts.d7, f.week);
  if (g7 != null) return { pct: g7, window: '7d' };
  return { pct: null, window: null };
}

/**
 * 活跃度分 ∈ [0,1]（PRD §5.2）
 * 近 90 天有提交的周数权重 60% + 近 90 天发版次数权重 40%
 * last_commit / last_release 由 pipeline 以 ISO 日期字符串传入
 */
export function activityScore(
  lastCommit: string | null | undefined,
  lastRelease: string | null | undefined,
  now: Date = new Date(),
): number {
  const day = 86_400_000;
  const commitWeeks = lastCommit
    ? (now.getTime() - new Date(lastCommit).getTime()) / (7 * day)
    : Infinity;
  const commitPart = commitWeeks === Infinity
    ? 0
    : Math.min(1, Math.max(0, 1 - commitWeeks / 13)); // 90 天内活跃→1，超过 90 天线性衰减

  // release 部分：pipeline 传最近发版日期，90 天内发过版→1，否则 0.5 衰减
  let releasePart = 0;
  if (lastRelease) {
    const releaseDays = (now.getTime() - new Date(lastRelease).getTime()) / day;
    releasePart = releaseDays <= 90 ? 1 : Math.max(0, 1 - (releaseDays - 90) / 180);
  }
  return Number((0.6 * commitPart + 0.4 * releasePart).toFixed(3));
}

/**
 * 休眠门槛：近 180 天既无提交也无发版 → 视为停更（PRD §4.4 活跃必要条件）。
 * 停更项目移出主榜（不排名），详情页保留并标记 dormant。
 */
export const DORMANT_DAYS = 180;

export function isDormant(
  lastCommit: string | null | undefined,
  lastRelease: string | null | undefined,
  now: Date = new Date(),
  days = DORMANT_DAYS,
): boolean {
  const times = [lastCommit, lastRelease].filter((v): v is string => typeof v === 'string');
  if (times.length === 0) return false; // 无任何时间戳 = 未知，不臆测
  const newest = Math.max(...times.map((t) => new Date(t).getTime()));
  if (!Number.isFinite(newest)) return false;
  return now.getTime() - newest > days * 86_400_000;
}

/** 数据完整度等级（PRD §5.7）：有 star + 任一安装/商店指标 → L1，只有部分 → L2，几乎全缺 → L3 */
export function dataLevel(
  stars: number | null | undefined,
  installs: number | null | undefined,
): 'L1' | 'L2' | 'L3' {
  if (stars != null && installs != null) return 'L1';
  if (stars != null || installs != null) return 'L2';
  return 'L3';
}
