export const FLOOR = { day: 50, week: 50, month: 200 } as const;
export function absoluteDelta(now: number | null | undefined, then: number | null | undefined): number | null { return now == null || then == null ? null : now - then; }
export function growthPct(now: number | null | undefined, then: number | null | undefined, floor: number): number | null {
  if (now == null || then == null || then < floor || then <= 0) return null;
  return (now - then) / then;
}
export type GrowthWindow = '30d' | '14d' | '7d';
export function growthWithWindow(opts: {
  now: number | null | undefined; d30: number | null | undefined; d14: number | null | undefined; d7: number | null | undefined;
  floors?: { month: number; week: number };
}): { pct: number | null; window: GrowthWindow | null } {
  const f = opts.floors ?? { month: FLOOR.month, week: FLOOR.week };
  const now = opts.now;
  if (now == null) return { pct: null, window: null };
  for (const [window, then, floor] of [['30d', opts.d30, f.month], ['14d', opts.d14, f.week], ['7d', opts.d7, f.week]] as const) {
    const pct = growthPct(now, then, floor);
    if (pct != null) return { pct, window };
  }
  return { pct: null, window: null };
}
export function activityScore(lastCommit: string | null | undefined, lastRelease: string | null | undefined, now: Date = new Date()): number {
  const day = 86_400_000;
  const commitWeeks = lastCommit ? (now.getTime() - new Date(lastCommit).getTime()) / (7 * day) : Infinity;
  const commitPart = commitWeeks === Infinity ? 0 : Math.min(1, Math.max(0, 1 - commitWeeks / 13));
  let releasePart = 0;
  if (lastRelease) {
    const releaseDays = (now.getTime() - new Date(lastRelease).getTime()) / day;
    releasePart = releaseDays <= 90 ? 1 : Math.max(0, 1 - (releaseDays - 90) / 180);
  }
  return Number((0.6 * commitPart + 0.4 * releasePart).toFixed(3));
}
export const DORMANT_DAYS = 180;
export function isDormant(lastCommit: string | null | undefined, lastRelease: string | null | undefined, now: Date = new Date(), days = DORMANT_DAYS): boolean {
  const times = [lastCommit, lastRelease].filter((v): v is string => typeof v === 'string');
  if (!times.length) return false;
  const newest = Math.max(...times.map((t) => new Date(t).getTime()));
  return Number.isFinite(newest) && now.getTime() - newest > days * 86_400_000;
}
export function dataLevel(stars: number | null | undefined, installs: number | null | undefined): 'L1' | 'L2' | 'L3' {
  if (stars != null && installs != null) return 'L1';
  return stars != null || installs != null ? 'L2' : 'L3';
}
