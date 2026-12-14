export const FLOOR = { day: 50, week: 50, month: 200 } as const;
export function absoluteDelta(
  now: number | null | undefined,
  then: number | null | undefined,
): number | null {
  if (now == null || then == null) return null;
  return now - then;
}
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
  let releasePart = 0;
  if (lastRelease) {
    const releaseDays = (now.getTime() - new Date(lastRelease).getTime()) / day;
    releasePart = releaseDays <= 90 ? 1 : Math.max(0, 1 - (releaseDays - 90) / 180);
  }
  return Number((0.6 * commitPart + 0.4 * releasePart).toFixed(3));
}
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
export function dataLevel(
  stars: number | null | undefined,
  installs: number | null | undefined,
): 'L1' | 'L2' | 'L3' {
  if (stars != null && installs != null) return 'L1';
  if (stars != null || installs != null) return 'L2';
  return 'L3';
}
