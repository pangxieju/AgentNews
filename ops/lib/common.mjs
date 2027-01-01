import { existsSync, readFileSync } from 'node:fs';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const beijingDate = (d = new Date()) => new Date(d.getTime() + 8 * 3_600_000).toISOString().slice(0, 10);
export const isoDay = (value) => { const d = new Date(value); return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10); };
export function loadEnv(root = ROOT) { for (const f of ['.env.local', '.env']) try { process.loadEnvFile(join(root, f)); } catch {} }
export const arg = (name, fallback = '', argv = process.argv) => {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = argv.indexOf(`--${name}`);
  return i !== -1 ? (argv[i + 1] ?? fallback) : fallback;
};
export async function fetchText(url, opts = {}) {
  const { headers = {}, method = 'GET', body, timeoutMs = 30_000, retries = 0, retryDelayMs = 1000, withUrl = false } = opts;
  let last;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, { method, body, headers, signal: AbortSignal.timeout(timeoutMs) });
      if (!res.ok) throw new Error(`${withUrl ? `${url} → ` : ''}HTTP ${res.status}`);
      return await res.text();
    } catch (e) { last = e; if (attempt < retries) await sleep(retryDelayMs * (attempt + 1)); }
  }
  throw last instanceof Error ? last : new Error(String(last));
}
export const fetchJson = async (url, opts = {}) => JSON.parse(await fetchText(url, { ...opts, headers: { accept: 'application/json', ...opts.headers } }));
export async function readJson(file, fallback = null) { try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; } }
export async function writeJson(file, value, { atomic = false } = {}) {
  await mkdir(dirname(file), { recursive: true });
  const text = `${JSON.stringify(value, null, 2)}\n`;
  if (!atomic) return writeFile(file, text, 'utf8');
  await writeFile(`${file}.tmp`, text, 'utf8');
  await rename(`${file}.tmp`, file);
}
const NAMED = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', middot: '·', copy: '©', reg: '®', trade: '™',
};
const codePoint = (n) => { try { return String.fromCodePoint(n); } catch { return ''; } };
export const decodeEntities = (input) =>
  String(input ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => codePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => codePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (m, name) => NAMED[name.toLowerCase()] ?? m);
export function tag(block, name) { const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i')); return m ? m[1] : ''; }
export function attr(block, name, attribute) { const m = block.match(new RegExp(`<${name}\\b[^>]*\\b${attribute}="([^"]*)"`, 'i')); return m ? decodeEntities(m[1]) : ''; }
export function d1Client(id) {
  for (const f of ['.env.local', '.env']) {
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  const token = process.env.CLOUDFLARE_API_TOKEN, account = process.env.CLOUDFLARE_ACCOUNT_ID;
  if (!token || !account) { console.error('缺少 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID'); process.exit(1); }
  return async (sql, params = []) => {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${id}/query`, {
      method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ sql, params }),
    });
    const json = await res.json();
    if (!json.success) throw new Error(JSON.stringify(json.errors ?? json));
    return json.result?.[0]?.results ?? [];
  };
}
