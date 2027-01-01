import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Metrics, ScoreReference } from '@agentnews/core';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'), DATA_DIR = join(ROOT, 'data');
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
export const errMsg = (e: unknown): string => (e instanceof Error ? e.message : String(e));
export const finite = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
export const num = (v: unknown): number => { const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : 0; };
export const numOrNull = (v: unknown): number | null => { if (v == null) return null; const n = typeof v === 'number' ? v : Number(v); return Number.isFinite(n) ? n : null; };
export const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
export const bucketOf = (s: { oss_bucket: string }): 'open' | 'closed' => (s.oss_bucket === 'closed' ? 'closed' : 'open');
export const beijingDate = (d = new Date()): string => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
export const shiftDate = (date: string, days: number): string => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };
export const loadEnv = (): void => { for (const file of ['.env.local', '.env']) try { process.loadEnvFile(join(ROOT, file)); } catch {} };
export const isMain = (metaUrl: string): boolean => !!process.argv[1] && metaUrl.endsWith(process.argv[1].replace(/\\/g, '/'));
export const argValue = (argv: string[], name: string): string | undefined => {
  const pre = `--${name}=`, hit = argv.find((a) => a.startsWith(pre));
  if (hit) return hit.slice(pre.length);
  const i = argv.indexOf(`--${name}`); return i >= 0 ? argv[i + 1] : undefined;
};
export const arg = (argv: string[], name: string, fallback = ''): string => argValue(argv, name) ?? fallback;
export const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);
export const sortObj = <T>(o: Record<string, T>, cmp: (a: string, b: string) => number = (a, b) => (a < b ? -1 : a > b ? 1 : 0)): Record<string, T> => Object.fromEntries(Object.entries(o).sort(([a], [b]) => cmp(a, b)));
export const githubHeaders = (ua: string, token?: string, accept = 'application/vnd.github+json'): Record<string, string> => ({ Accept: accept, 'User-Agent': ua, ...(token ? { Authorization: `Bearer ${token}` } : {}) });
export const cli = (fn: () => Promise<unknown>): void => { fn().catch((e: unknown) => { console.error(e); process.exit(1); }); };
export const readJson = <T>(path: string): Promise<T> => readFile(path, 'utf8').then((raw) => JSON.parse(raw) as T);
export const readJsonOr = async <T>(path: string, fallback: T): Promise<T> => { try { return await readJson<T>(path); } catch { return fallback; } };
export const writeText = async (path: string, text: string): Promise<void> => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, text); };
export async function writeJson(path: string, value: unknown, opts: { pretty?: boolean; newline?: boolean } = {}): Promise<void> {
  const { pretty = true, newline = true } = opts;
  await writeText(path, JSON.stringify(value, null, pretty ? 2 : undefined) + (newline ? '\n' : ''));
}
export const writeDated = async (dir: string, date: string, value: unknown, ext = 'json', opts: { newline?: boolean } = {}): Promise<string> => { const path = join(dir, `${date}.${ext}`); await writeJson(path, value, opts); return path; };
export async function readSnapshotMetrics(snapshotsDir: string, date: string): Promise<Record<string, Metrics> | null> {
  try {
    const out: Record<string, Metrics> = {};
    for (const line of (await readFile(join(snapshotsDir, `${date}.jsonl`), 'utf8')).split('\n')) {
      if (!line.trim()) continue;
      const row = JSON.parse(line) as { slug: string; metrics?: Metrics }; out[row.slug] = row.metrics ?? {};
    }
    return out;
  } catch { return null; }
}
export async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length); let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (cursor < items.length) { const i = cursor++; out[i] = await fn(items[i]!); } }));
  return out;
}
export async function retry<T>(fn: () => Promise<T>, attempts: number, delayMs: number): Promise<T> {
  let err: unknown;
  for (let i = 0; i < attempts; i++) { try { return await fn(); } catch (e) { err = e; if (i < attempts - 1) await sleep(delayMs * (i + 1)); } }
  throw err instanceof Error ? err : new Error(String(err));
}
export async function fetchJson<T>(url: string, opts: RequestInit & { timeoutMs?: number; retries?: number; retryDelayMs?: number; label?: string; errorUrl?: boolean } = {}): Promise<T> {
  const { timeoutMs, retries = 0, retryDelayMs = 1500, label = 'fetch', errorUrl = false, headers, ...init } = opts;
  const run = async (): Promise<T> => {
    const res = await fetch(url, { ...init, headers, signal: timeoutMs ? AbortSignal.timeout(timeoutMs) : init.signal });
    if (!res.ok) throw new Error(`${label}: ${res.status}${errorUrl ? ` ${url}` : ''}`);
    return (await res.json()) as T;
  };
  if (!retries) return run();
  let last: unknown;
  for (let i = 0; i <= retries; i++) { try { return await run(); } catch (e) { last = e; if (i < retries) await sleep(retryDelayMs * (i + 1)); } }
  throw last instanceof Error ? last : new Error(`${label}: ${String(last)}`);
}
export async function tryModule<T>(label: string, fn: () => Promise<T>, msg = '跳过'): Promise<T | null> {
  try { return await fn(); } catch (e) { console.warn(`[${label}] ${msg}：${errMsg(e)}`); return null; }
}
export const fromReference = (ref: ScoreReference): Record<string, number[]> => { const o: Record<string, number[]> = {}; for (const [k, v] of ref) o[k] = v; return o; };
export const toReference = (group: Record<string, number[]>): ScoreReference => { const m: ScoreReference = new Map(); for (const [k, v] of Object.entries(group)) m.set(k as never, v); return m; };
