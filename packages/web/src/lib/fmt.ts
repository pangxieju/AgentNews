/**
 * 共享日期格式化：把 ISO `YYYY-MM-DD` 拆成 MM-DD（或 YYYY-MM-DD）。
 * 只取数字段，en-US / zh-CN 的输出一致；集中一处避免 7 个视图各写一份。
 */
const MD = new Intl.DateTimeFormat('en-US', { month: '2-digit', day: '2-digit', timeZone: 'UTC' });
const FULL = new Intl.DateTimeFormat('en-US', {
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  timeZone: 'UTC',
});

export function fmtDate(iso: string, full = false): string {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso;
  const parts = (full ? FULL : MD).formatToParts(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return full ? `${pick('year')}-${pick('month')}-${pick('day')}` : `${pick('month')}-${pick('day')}`;
}

/** 用量榜共享格式化：token 数、份额、价格、上下文窗口。 */
export const fmtTokens = (n: number | null | undefined): string => {
  if (n == null) return '—';
  if (n >= 1e12) return `${(n / 1e12).toFixed(n >= 1e13 ? 0 : 1)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return String(Math.round(n));
};
export const fmtShare = (v: number | null | undefined): string =>
  v == null ? '—' : `${(v * 100).toFixed(v < 0.01 ? 2 : 1)}%`;
export const fmtPrice = (v: number | null | undefined): string =>
  v == null ? '—' : `$${v < 0.1 ? v.toFixed(3) : v.toFixed(2)}`;
export const fmtCtx = (v: number | null | undefined): string => {
  if (v == null) return '—';
  if (v >= 1_000_000) return `${(v / 1_000_000).toFixed(v >= 10_000_000 ? 0 : 1)}M`;
  if (v >= 1_000) return `${Math.round(v / 1_000)}K`;
  return String(v);
};
