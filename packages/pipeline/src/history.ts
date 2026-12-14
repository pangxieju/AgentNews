import { mkdir, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

const DAY = 86_400_000;
const iso = (t: number): string => new Date(t).toISOString().slice(0, 10);
type SourceLite = { kind: string; identifier: string; is_primary?: boolean };
type AgentLite = { slug: string; sources: SourceLite[] };
export type InstallHistoryRow = {
  installs_1d_ago: number | null;
  installs_7d_ago: number | null;
  installs_30d_ago: number | null;
  channel: 'npm' | 'pypi';
};
export type InstallHistory = {
  date: string;
  agents: Record<string, InstallHistoryRow>;
};
export function weeklyWindowEnding(series: Map<string, number>, endDate: string): number | null {
  const end = new Date(`${endDate}T00:00:00Z`).getTime();
  if (!Number.isFinite(end)) return null;
  let sum = 0;
  let seen = 0;
  for (let i = 0; i < 7; i++) {
    const v = series.get(iso(end - i * DAY));
    if (v == null) continue;
    sum += v;
    seen++;
  }
  return seen >= 5 ? sum : null;
}
async function fetchNpmSeries(pkg: string, start: string, end: string): Promise<Map<string, number>> {
  const res = await fetch(
    `https://api.npmjs.org/downloads/range/${start}:${end}/${encodeURIComponent(pkg)}`,
    { headers: { 'User-Agent': 'agentnews-m0 (github.com/pangxieju/AgentNews)' } },
  );
  if (!res.ok) throw new Error(`npm range ${pkg}: ${res.status}`);
  const data = (await res.json()) as { downloads?: { day: string; downloads: number }[] };
  const out = new Map<string, number>();
  for (const d of data.downloads ?? []) {
    if (typeof d.downloads === 'number') out.set(d.day, d.downloads);
  }
  return out;
}
async function fetchPypiSeries(pkg: string): Promise<Map<string, number>> {
  const res = await fetch(
    `https://pypistats.org/api/packages/${encodeURIComponent(pkg)}/overall?mirrors=false`,
    { headers: { 'User-Agent': 'agentnews-m0 (github.com/pangxieju/AgentNews)' } },
  );
  if (!res.ok) throw new Error(`pypi stats ${pkg}: ${res.status}`);
  const data = (await res.json()) as { data?: { date: string; downloads: number }[] };
  const out = new Map<string, number>();
  for (const d of data.data ?? []) {
    if (typeof d.downloads === 'number') out.set(d.date, d.downloads);
  }
  return out;
}
async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let cursor = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const i = cursor++;
      out[i] = await fn(items[i]!);
    }
  });
  await Promise.all(workers);
  return out;
}
export async function collectInstallHistory(agents: AgentLite[], date: string): Promise<InstallHistory> {
  const now = new Date(`${date}T00:00:00Z`).getTime();
  if (!Number.isFinite(now)) throw new Error(`invalid date: ${date}`);
  const start = iso(now - 40 * DAY);
  const end = iso(now - DAY);
  const targets = agents
    .map((a) => {
      const npm = a.sources.find((s) => s.kind === 'npm');
      if (npm) return { slug: a.slug, kind: 'npm' as const, identifier: npm.identifier };
      const pypi = a.sources.find((s) => s.kind === 'pypi');
      if (pypi) return { slug: a.slug, kind: 'pypi' as const, identifier: pypi.identifier };
      return null;
    })
    .filter((x): x is { slug: string; kind: 'npm' | 'pypi'; identifier: string } => x !== null);
  const rows = await mapLimit(targets, 6, async (t) => {
    try {
      const series =
        t.kind === 'npm'
          ? await fetchNpmSeries(t.identifier, start, end)
          : await fetchPypiSeries(t.identifier);
      if (series.size === 0) return null;
      const row: InstallHistoryRow = {
        installs_1d_ago: weeklyWindowEnding(series, iso(now - DAY)),
        installs_7d_ago: weeklyWindowEnding(series, iso(now - 7 * DAY)),
        installs_30d_ago: weeklyWindowEnding(series, iso(now - 30 * DAY)),
        channel: t.kind,
      };
      return { slug: t.slug, row };
    } catch (e) {
      console.warn(`[history] ${t.slug}: ${e instanceof Error ? e.message : String(e)}`);
      return null;
    }
  });
  const out: InstallHistory = { date, agents: {} };
  for (const r of rows) {
    if (r) out.agents[r.slug] = r.row;
  }
  return out;
}
export async function writeInstallHistory(path: string, history: InstallHistory): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(history, null, 2)}\n`);
}
