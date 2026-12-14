const DAY = 86_400_000;
const HOUR = 3_600_000;
export function parseTime(iso: string | null | undefined): number | null {
  if (typeof iso !== 'string' || !iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}
export function elapsedHours(iso: string | null | undefined, now: Date): number | null {
  const t = parseTime(iso);
  if (t == null) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / HOUR));
}
export function elapsedDays(iso: string | null | undefined, now: Date): number | null {
  const h = elapsedHours(iso, now);
  return h == null ? null : Math.floor(h / 24);
}
export function median(values: number[]): number | null {
  const nums = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (nums.length === 0) return null;
  const mid = nums.length >> 1;
  return nums.length % 2 === 1 ? nums[mid]! : (nums[mid - 1]! + nums[mid]!) / 2;
}
export function medianReleaseGapDays(times: (string | null | undefined)[]): number | null {
  const ms = [...new Set(times.map(parseTime).filter((t): t is number => t != null))].sort(
    (a, b) => a - b,
  );
  if (ms.length < 2) return null;
  const gaps = ms.slice(1).map((t, i) => (t - ms[i]!) / DAY);
  const m = median(gaps);
  return m == null ? null : Math.round(m * 10) / 10;
}
export function releasesWithinDays(
  times: (string | null | undefined)[],
  days: number,
  now: Date,
): number | null {
  const ms = [...new Set(times.map(parseTime).filter((t): t is number => t != null))];
  if (ms.length === 0) return null;
  const cutoff = now.getTime() - days * DAY;
  return ms.filter((t) => t >= cutoff && t <= now.getTime()).length;
}
export function backlogPer1kStars(
  openIssues: number | null | undefined,
  stars: number | null | undefined,
  floorStars = 1000,
): number | null {
  if (typeof openIssues !== 'number' || typeof stars !== 'number') return null;
  if (!Number.isFinite(openIssues) || !Number.isFinite(stars)) return null;
  if (stars < floorStars || openIssues < 0) return null;
  return Math.round((openIssues / stars) * 1000 * 10) / 10;
}
export function forkStarPct(
  forks: number | null | undefined,
  stars: number | null | undefined,
): number | null {
  if (typeof forks !== 'number' || typeof stars !== 'number') return null;
  if (!Number.isFinite(forks) || !Number.isFinite(stars) || stars <= 0 || forks < 0) return null;
  return Math.round((forks / stars) * 1000) / 10;
}
