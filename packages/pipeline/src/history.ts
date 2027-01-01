import { fetchJson, mapLimit, writeJson } from './lib.js';

const DAY = 86_400_000, UA = 'agentnews-m0 (github.com/pangxieju/AgentNews)';
const iso = (t: number): string => new Date(t).toISOString().slice(0, 10);
type SourceLite = { kind: string; identifier: string; is_primary?: boolean };
type AgentLite = { slug: string; sources: SourceLite[] };
export type InstallHistoryRow = { installs_1d_ago: number | null; installs_7d_ago: number | null; installs_30d_ago: number | null; channel: 'npm' | 'pypi' };
export type InstallHistory = { date: string; agents: Record<string, InstallHistoryRow> };
export function weeklyWindowEnding(series: Map<string, number>, endDate: string): number | null {
  const end = new Date(`${endDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(end)) return null;
  let sum = 0, seen = 0;
  for (let i = 0; i < 7; i++) { const v = series.get(iso(end - i * DAY)); if (v != null) { sum += v; seen++; } }
  return seen >= 5 ? sum : null;
}
async function fetchSeries(t: { kind: 'npm' | 'pypi'; identifier: string }, start: string, end: string) {
  const out = new Map<string, number>();
  if (t.kind === 'npm') {
    const data = await fetchJson<{ downloads?: { day: string; downloads: number }[] }>(`https://api.npmjs.org/downloads/range/${start}:${end}/${encodeURIComponent(t.identifier)}`, { headers: { 'User-Agent': UA }, label: `npm range ${t.identifier}` });
    for (const d of data.downloads ?? []) if (typeof d.downloads === 'number') out.set(d.day, d.downloads);
  } else {
    const data = await fetchJson<{ data?: { date: string; downloads: number }[] }>(`https://api.pypistats.org/api/packages/${encodeURIComponent(t.identifier)}/overall?mirrors=false`, { headers: { 'User-Agent': UA }, label: `pypi stats ${t.identifier}` });
    for (const d of data.data ?? []) if (typeof d.downloads === 'number') out.set(d.date, d.downloads);
  }
  return out;
}
export async function collectInstallHistory(agents: AgentLite[], date: string): Promise<InstallHistory> {
  const now = new Date(`${date}T00:00:00Z`).getTime();
  if (!Number.isFinite(now)) throw new Error(`invalid date: ${date}`);
  const start = iso(now - 40 * DAY), end = iso(now - DAY);
  const targets = agents.map((a) => { const src = a.sources.find((s) => s.kind === 'npm') ?? a.sources.find((s) => s.kind === 'pypi'); return src && { slug: a.slug, kind: src.kind as 'npm' | 'pypi', identifier: src.identifier }; }).filter((x): x is { slug: string; kind: 'npm' | 'pypi'; identifier: string } => x != null);
  const rows = await mapLimit(targets, 6, async (t) => {
    try {
      const series = await fetchSeries(t, start, end);
      if (series.size === 0) return null;
      return { slug: t.slug, row: { installs_1d_ago: weeklyWindowEnding(series, iso(now - DAY)), installs_7d_ago: weeklyWindowEnding(series, iso(now - 7 * DAY)), installs_30d_ago: weeklyWindowEnding(series, iso(now - 30 * DAY)), channel: t.kind } satisfies InstallHistoryRow };
    } catch (e) { console.warn(`[history] ${t.slug}: ${e instanceof Error ? e.message : String(e)}`); return null; }
  });
  const out: InstallHistory = { date, agents: {} };
  for (const r of rows) if (r) out.agents[r.slug] = r.row;
  return out;
}
export const writeInstallHistory = (path: string, history: InstallHistory): Promise<void> => writeJson(path, history);
