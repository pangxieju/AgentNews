import { mkdir, readdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA_DIR = join(ROOT, 'data');
const REPO = process.env.GITHUB_REPOSITORY?.trim() || 'pangxieju/AgentNews';
const BRANCH = process.env.GITHUB_REF_NAME?.trim() || 'main';
const MAX_FILES = 120;
const DATE_FILE = /^\d{4}-\d{2}-\d{2}\.(json|jsonl)$/;
const DIRS = [
  { key: 'scores', ext: '.json' },
  { key: 'snapshots', ext: '.jsonl' },
  { key: 'history', ext: '.json' },
  { key: 'usage', ext: '.json' },
] as const;
type Logger = (message: string) => void;
type GitHubEntry = {
  name: string;
  type: string;
  download_url: string | null;
};
export type HistorySyncResult = {
  fetched: number;
  files: string[];
  missingDates: string[];
};
function ghHeaders(token?: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agentnews-history-sync',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}
async function listRemote(dir: string, token?: string): Promise<GitHubEntry[] | null> {
  const url = `https://api.github.com/repos/${REPO}/contents/data/${dir}?ref=${encodeURIComponent(BRANCH)}&per_page=100`;
  const res = await fetch(url, { headers: ghHeaders(token) });
  if (!res.ok) return null;
  const json = (await res.json()) as unknown;
  return Array.isArray(json) ? (json as GitHubEntry[]) : null;
}
function validate(name: string, text: string): void {
  if (name.endsWith('.jsonl')) {
    for (const line of text.split('\n')) if (line.trim()) JSON.parse(line);
    return;
  }
  const parsed = JSON.parse(text) as unknown;
  if (!parsed || typeof parsed !== 'object') throw new Error('not an object');
}
function dateRangeMissing(dates: string[]): string[] {
  if (dates.length < 2) return [];
  const known = new Set(dates);
  const out: string[] = [];
  const start = new Date(`${dates[0]}T00:00:00Z`);
  const end = new Date(`${dates[dates.length - 1]}T00:00:00Z`);
  for (let t = start.getTime(); t <= end.getTime(); t += 86_400_000) {
    const d = new Date(t).toISOString().slice(0, 10);
    if (!known.has(d)) out.push(d);
  }
  return out;
}
export async function syncRemoteHistory(
  opts: { dataDir?: string; token?: string; log?: Logger } = {},
): Promise<HistorySyncResult> {
  const log = opts.log ?? ((m: string) => console.log(m));
  const dataDir = opts.dataDir ?? DATA_DIR;
  if (process.env.SKIP_HISTORY_SYNC === '1' || process.env.VITEST) {
    return { fetched: 0, files: [], missingDates: [] };
  }
  const fetched: string[] = [];
  for (const dir of DIRS) {
    const localDir = join(dataDir, dir.key);
    await mkdir(localDir, { recursive: true });
    let local = new Set<string>();
    try {
      local = new Set(await readdir(localDir));
    } catch {}
    let remote: GitHubEntry[] | null = null;
    try {
      remote = await listRemote(dir.key, opts.token);
    } catch (e) {
      log(`[history-sync] ${dir.key} 列表失败：${e instanceof Error ? e.message : e}`);
      continue;
    }
    if (!remote) {
      log(`[history-sync] ${dir.key} 远端不可用，跳过`);
      continue;
    }
    for (const entry of remote) {
      if (fetched.length >= MAX_FILES) break;
      if (entry.type !== 'file' || !DATE_FILE.test(entry.name) || !entry.name.endsWith(dir.ext)) continue;
      if (local.has(entry.name) || !entry.download_url) continue;
      try {
        const res = await fetch(entry.download_url, { headers: ghHeaders(opts.token) });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const text = await res.text();
        validate(entry.name, text);
        await writeFile(join(localDir, entry.name), text.endsWith('\n') ? text : `${text}\n`);
        local.add(entry.name);
        fetched.push(`${dir.key}/${entry.name}`);
      } catch (e) {
        log(`[history-sync] ${dir.key}/${entry.name} 下载失败：${e instanceof Error ? e.message : e}`);
      }
    }
  }
  let missingDates: string[] = [];
  try {
    const scores = (await readdir(join(dataDir, 'scores')))
      .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
      .map((f) => f.slice(0, 10))
      .sort();
    missingDates = dateRangeMissing(scores);
  } catch {}
  return { fetched: fetched.length, files: fetched, missingDates };
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  for (const file of ['.env.local', '.env']) {
    try {
      process.loadEnvFile(join(ROOT, file));
    } catch {}
  }
  const token = process.env.GITHUB_TOKEN?.trim();
  syncRemoteHistory({ token }).then(
    (r) => {
      console.log(
        `[history-sync] 补齐 ${r.fetched} 份` +
          (r.files.length ? `：${r.files.slice(0, 8).join(', ')}${r.files.length > 8 ? '…' : ''}` : ''),
      );
      if (r.missingDates.length) {
        console.warn(`[history-sync] 远端仍缺 ${r.missingDates.length} 天：${r.missingDates.join(', ')}`);
      }
    },
    (e: unknown) => {
      console.error(e);
      process.exit(1);
    },
  );
}
