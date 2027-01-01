import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Agent } from '@agentnews/core';
import { exists, mapLimit, readJsonOr, sleep, sortObj, writeJson } from './lib.js';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 AgentNewsBot/1.0 (+https://agentnews-c5h.pages.dev)';
const HTML_HEADERS = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', 'Accept-Language': 'en-US,en;q=0.9,zh-CN;q=0.8' };
const IMAGE_HEADERS = { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' }, MAX_BYTES = 1536 * 1024, TIMEOUT_MS = 12_000;
export type IconRecord = { file: string; w: number; h: number; url?: string; source: 'override' | 'manifest' | 'html' | 'well-known' | 'readme' | 'logo' | 'github' | 'google' | 'ddg' };
export type IconManifest = Record<string, IconRecord>;
const ascii = (buf: Buffer, a: number, b: number) => buf.subarray(a, b).toString('ascii');
type Image = { buf: Buffer; ext: string; w: number; h: number };
function sniff(buf: Buffer): Image | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return { buf, ext: 'png', w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
  if (ascii(buf, 0, 3) === 'GIF') return { buf, ext: 'gif', w: buf.readUInt16LE(6), h: buf.readUInt16LE(8) };
  if (ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') {
    const kind = ascii(buf, 12, 16);
    if (kind === 'VP8X') return { buf, ext: 'webp', w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
    if (kind === 'VP8L') { const b = buf.readUInt32LE(21); return { buf, ext: 'webp', w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 }; }
    return { buf, ext: 'webp', w: 0, h: 0 };
  }
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) {
    const count = buf.readUInt16LE(4); let best = { w: 0, h: 0 };
    for (let i = 0; i < count; i++) { const off = 6 + i * 16; if (off + 2 >= buf.length) break; const w = buf[off] === 0 ? 256 : buf[off]!, h = buf[off + 1] === 0 ? 256 : buf[off + 1]!; if (w * h > best.w * best.h) best = { w, h }; }
    return { buf, ext: 'ico', ...best };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    for (let i = 2; i + 9 < buf.length;) {
      if (buf[i] !== 0xff) { i++; continue; }
      const marker = buf[i + 1]!;
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { buf, ext: 'jpg', h: buf.readUInt16BE(i + 5), w: buf.readUInt16BE(i + 7) };
      i += 2 + buf.readUInt16BE(i + 2);
    }
    return { buf, ext: 'jpg', w: 0, h: 0 };
  }
  const head = buf.subarray(0, 400).toString('utf8').trim().toLowerCase();
  return head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg')) ? { buf, ext: 'svg', w: 0, h: 0 } : null;
}
async function get<T>(url: string, headers: Record<string, string>, read: (res: Response) => Promise<T | null>, timeoutMs = TIMEOUT_MS): Promise<T | null> {
  try { const res = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' }); return res.ok ? await read(res) : null; } catch { return null; }
}
const fetchImage = (url: string, timeoutMs = TIMEOUT_MS): Promise<Image | null> => get(url, IMAGE_HEADERS, async (res) => {
  const type = res.headers.get('content-type') ?? '';
  if (!/image\//i.test(type) && !/octet-stream/i.test(type)) return null;
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) return null;
  const buf = Buffer.from(await res.arrayBuffer()); return buf.length && buf.length <= MAX_BYTES ? sniff(buf) : null;
}, timeoutMs);
const fetchHtmlOnce = (url: string, timeoutMs: number) => get(url, HTML_HEADERS, async (res) => {
  if (!/text\/html/i.test(res.headers.get('content-type') ?? '')) return null;
  return { html: (await res.text()).slice(0, 600_000), url: res.url || url };
}, timeoutMs);
const fetchHtml = async (url: string, timeoutMs = TIMEOUT_MS) => { const first = await fetchHtmlOnce(url, timeoutMs); if (first) return first; await sleep(500); return fetchHtmlOnce(url, timeoutMs); };
type Candidate = { url: string; score: number; source: IconRecord['source']; square?: boolean };
const NOT_A_SITE = [/^github\.com$/i, /\.github\.io$/i, /^gist\.github\.com$/i, /^raw\.githubusercontent\.com$/i, /^learn\.microsoft\.com$/i, /(^|\.)huggingface\.co$/i, /\.gitbook\.io$/i, /\.readthedocs\.(io|org)$/i, /^npmjs\.com$/i, /^pypi\.org$/i];
function siteOrigin(agent: Agent): { origin: string; page: string } | null {
  if (!agent.homepage) return null;
  try { const u = new URL(agent.homepage); return /^https?:$/.test(u.protocol) && !NOT_A_SITE.some((re) => re.test(u.hostname)) ? { origin: u.origin, page: u.toString() } : null; } catch { return null; }
}
const attr = (tag: string, name: string): string | null => { const m = tag.match(new RegExp(`${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i')); return m ? (m[2] ?? m[3] ?? m[4] ?? null) : null; };
function sizeScore(sizes: string | null): number {
  if (!sizes) return 0;
  if (/any/i.test(sizes)) return 4096;
  let best = 0; for (const part of sizes.split(/\s+/)) { const m = part.match(/^(\d+)x(\d+)$/i); if (m) best = Math.max(best, Number(m[1]) * Number(m[2])); }
  return best;
}
const resolveUrl = (raw: string, base: string): string | null => { try { const url = new URL(raw, base).toString(); return /^https?:/i.test(url) ? url : null; } catch { return null; } };
const iconScore = (url: string, sizes: string | null, type: string): number => { let score = sizeScore(sizes); if (/svg/i.test(type) || /\.svg(\?|$)/i.test(url)) score = Math.max(score, 4096); return score; };
function htmlCandidates(html: string, pageUrl: string): Candidate[] {
  const out: Candidate[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = (attr(tag, 'rel') ?? '').toLowerCase(), href = attr(tag, 'href'); if (!href || !/icon/i.test(rel)) continue;
    const url = /^data:image\//i.test(href) ? href : resolveUrl(href, pageUrl); if (!url) continue;
    let score = iconScore(url, attr(tag, 'sizes'), (attr(tag, 'type') ?? '').toLowerCase());
    if (/apple-touch-icon/i.test(rel)) score += 2048; if (/mask-icon/i.test(rel)) score -= 500;
    out.push({ url, score: score || 32 * 32, source: 'html' });
  }
  return out.sort((a, b) => b.score - a.score);
}
function metaCandidates(html: string, pageUrl: string): Candidate[] {
  const out: Candidate[] = [], keys = /^(og:image|og:image:url|og:image:secure_url|twitter:image|twitter:image:src)$/;
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = (attr(tag, 'property') ?? attr(tag, 'name') ?? '').toLowerCase(); if (!keys.test(key)) continue;
    const content = attr(tag, 'content'), url = content ? resolveUrl(content, pageUrl) : null; if (url) out.push({ url, score: 1024, source: 'html', square: true });
  }
  return out;
}
const wellKnown = (origin: string): Candidate[] => [{ url: `${origin}/apple-touch-icon.png`, score: 180 * 180, source: 'well-known' }, { url: `${origin}/apple-touch-icon-precomposed.png`, score: 170 * 170, source: 'well-known' }];
const wellKnownFavicon = (origin: string): Candidate[] => [{ url: `${origin}/favicon.ico`, score: 32 * 32, source: 'well-known' }];
const fetchTextOnce = (url: string, headers: Record<string, string>, limit: number) => get(url, headers, async (res) => (await res.text()).slice(0, limit));
const fetchText = async (url: string, headers: Record<string, string>, limit: number) => { const first = await fetchTextOnce(url, headers, limit); if (first) return first; await sleep(500); return fetchTextOnce(url, headers, limit); };
async function manifestCandidates(html: string, pageUrl: string): Promise<Candidate[]> {
  const hrefs = new Set<string>(), out: Candidate[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) { if (!/manifest/i.test(attr(tag, 'rel') ?? '')) continue; const href = attr(tag, 'href'), url = href ? resolveUrl(href, pageUrl) : null; if (url) hrefs.add(url); }
  for (const href of [...hrefs].slice(0, 2)) {
    const json = await fetchText(href, { 'User-Agent': UA, Accept: 'application/manifest+json,application/json,*/*' }, 200_000); if (!json) continue;
    let icons: unknown; try { icons = (JSON.parse(json) as { icons?: unknown }).icons; } catch { continue; }
    if (!Array.isArray(icons)) continue;
    for (const icon of icons as Array<{ src?: unknown; sizes?: unknown; type?: unknown }>) {
      if (typeof icon.src !== 'string' || !icon.src) continue;
      const url = resolveUrl(icon.src, href); if (!url) continue;
      const score = iconScore(url, String(icon.sizes ?? ''), String(icon.type ?? '')); out.push({ url, score: score || 192 * 192, source: 'manifest' });
    }
  }
  return out.sort((a, b) => b.score - a.score);
}
const logoApiCandidates = (hostname: string, source: IconRecord['source'] = 'logo'): Candidate[] => {
  const h = encodeURIComponent(hostname);
  return [{ url: `https://icon.horse/icon/${h}`, score: 100_000, source }, { url: `https://favicone.com/${h}?s=256`, score: 90_000, source }, { url: `https://unavatar.io/${h}?fallback=false`, score: 80_000, source }, { url: `https://logo.clearbit.com/${h}`, score: 70_000, source }];
};
const parentHosts = (hostname: string): string[] => { const parts = hostname.split('.').filter(Boolean); return parts.slice(1, -1).map((_, i) => parts.slice(i + 1).join('.')); };
const BADGE_RE = /shields\.io|badgen|badge\.fury|codecov|travis-ci|circleci|appveyor|snyk\.io|deps\.rs|gitter|discord|opencollective|star-history|visitor-badge|hits\.se|npmjs\.com\/package\/[^\s]*\/badge/i;
function readmeImageCandidates(readmeText: string, rawBase: string): Candidate[] {
  const out: Candidate[] = [];
  const push = (src: string, alt: string): void => {
    if (!src || /^data:/i.test(src) || BADGE_RE.test(src) || BADGE_RE.test(alt) || /\.gif(\?|$)/i.test(src)) return;
    const isSvg = /\.svg(\?|$)/i.test(src), looksLogo = /logo|icon|brand|avatar|wordmark|mark/i.test(`${src} ${alt}`);
    if (!isSvg && !looksLogo) return;
    const url = resolveUrl(src, rawBase); if (url) out.push({ url, score: (isSvg ? 4096 : 1024) + (looksLogo ? 512 : 0), source: 'readme', square: !isSvg });
  };
  for (const m of readmeText.matchAll(/!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)) push(m[2]!, m[1]!);
  for (const m of readmeText.matchAll(/<img\b[^>]*>/gi)) { const src = attr(m[0], 'src'); if (src) push(src, attr(m[0], 'alt') ?? ''); }
  return out.sort((a, b) => b.score - a.score);
}
const README_NAMES = ['README.md', 'readme.md', 'README.markdown', 'Readme.md', 'README.rst'];
async function fetchReadme(owner: string, repo: string): Promise<{ text: string; base: string } | null> {
  const base = `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/`;
  for (const name of README_NAMES) { const text = await get(base + name, { 'User-Agent': UA, Accept: 'text/plain,*/*' }, async (res) => (await res.text()).slice(0, 300_000)); if (text) return { text, base }; }
  return null;
}
function decodeDataUrl(url: string): Image | null {
  const m = /^data:image\/[a-z0-9.+-]+(;base64)?,(.*)$/is.exec(url); if (!m) return null;
  try { const buf = m[1] ? Buffer.from(m[2]!, 'base64') : Buffer.from(decodeURIComponent(m[2]!), 'utf8'); return buf.length && buf.length <= MAX_BYTES ? sniff(buf) : null; } catch { return null; }
}
type Resolved = { image: Image; source: IconRecord['source']; url: string };
const hostOf = (url: string): string | null => { try { return new URL(url).hostname; } catch { return null; } };
export async function resolveIcon(agent: Agent): Promise<Resolved | null> {
  const tryList = async (cands: Candidate[], allowSmall = true): Promise<Resolved | null> => {
    let best: Resolved | null = null;
    for (const c of cands.slice(0, 6)) {
      const img = c.url.startsWith('data:') ? decodeDataUrl(c.url) : await fetchImage(c.url); if (!img) continue;
      const isVector = img.ext === 'svg';
      if (c.square && !isVector && img.w > 0 && img.h > 0) { const ratio = img.w / img.h; if (ratio < 0.75 || ratio > 1.34) continue; }
      if (isVector || Math.min(img.w, img.h) >= 64) return { image: img, source: c.source, url: c.url };
      if (!best || Math.min(img.w, img.h) > Math.min(best.image.w, best.image.h)) best = { image: img, source: c.source, url: c.url };
    }
    return allowSmall ? best : null;
  };
  if (agent.icon) { let img = await fetchImage(agent.icon); if (!img) { await sleep(600); img = await fetchImage(agent.icon); } if (img) return { image: img, source: 'override', url: agent.icon }; }
  const high = (r: Resolved | null, min = 64): r is Resolved => !!r && (r.image.ext === 'svg' || Math.min(r.image.w, r.image.h) >= min);
  const better = (a: Resolved | null, b: Resolved | null): Resolved | null => {
    if (!a) return b; if (!b) return a;
    const va = a.image.ext === 'svg', vb = b.image.ext === 'svg'; if (va !== vb) return va ? a : b;
    const sa = Math.min(a.image.w, a.image.h), sb = Math.min(b.image.w, b.image.h); if (sa !== sb) return sa > sb ? a : b;
    return a.image.ext === 'ico' && b.image.ext !== 'ico' ? b : a;
  };
  const tryListRetry = async (cands: Candidate[], allowSmall = true): Promise<Resolved | null> => { const first = await tryList(cands, allowSmall); if (first) return first; await sleep(600); return tryList(cands, allowSmall); };
  let fallback: Resolved | null = null, origin: string | null = null, host: string | null = null;
  const site = siteOrigin(agent);
  if (site) {
    const page = await fetchHtml(site.page); let pageOrigin = site.origin;
    if (page) {
      try { pageOrigin = new URL(page.url).origin; } catch {}
      const siteHost = hostOf(site.origin), pageHost = hostOf(pageOrigin);
      if (siteHost && pageHost && siteHost !== pageHost) { const own = await tryListRetry(logoApiCandidates(siteHost)); if (high(own, 128)) return own; fallback = better(fallback, own); }
      const mf = await tryList(await manifestCandidates(page.html, page.url)); if (high(mf, 128)) return mf; fallback = better(fallback, mf);
      const found = await tryList(htmlCandidates(page.html, page.url)); if (high(found)) return found; fallback = better(fallback, found);
      const og = await tryList(metaCandidates(page.html, page.url), false); if (og) return og;
    }
    for (const o of pageOrigin === site.origin ? [site.origin] : [pageOrigin, site.origin]) { const wk = await tryList(wellKnown(o), false); if (wk) return wk; }
    origin = pageOrigin; host = hostOf(pageOrigin);
  }
  const gh = agent.sources.find((s) => s.kind === 'github');
  if (gh && !agent.icon) { const [owner, repo] = gh.identifier.split('/'); if (owner && repo) { const readme = await fetchReadme(owner, repo); if (readme) { const r = await tryListRetry(readmeImageCandidates(readme.text, readme.base)); if (high(r)) return r; fallback = better(fallback, r); } } }
  if (host) { for (const h of [host, ...parentHosts(host)]) { const r = await tryListRetry(logoApiCandidates(h)); if (high(r, 128)) return r; fallback = better(fallback, r); } }
  if (fallback) return fallback;
  if (host) { for (const [source, url] of [['google', `https://www.google.com/s2/favicons?domain=${host}&sz=128`], ['ddg', `https://icons.duckduckgo.com/ip3/${host}.ico`]] as const) { const img = await fetchImage(url); if (img && Math.min(img.w, img.h) >= 32) return { image: img, source, url }; } }
  if (origin) { const fav = await tryList(wellKnownFavicon(origin)); if (fav) return fav; }
  const owner = gh?.identifier.split('/')[0];
  if (owner) { const url = `https://github.com/${owner}.png?size=192`, img = await fetchImage(url); if (img) return { image: img, source: 'github', url }; }
  return null;
}
export const SOURCE_RANK: Record<IconRecord['source'], number> = { override: 0, manifest: 1, html: 2, 'well-known': 3, readme: 4, logo: 5, google: 6, ddg: 7, github: 8 };
const pixels = (r: Pick<IconRecord, 'file' | 'w' | 'h'>): number => r.file.endsWith('.svg') ? 4096 : Math.min(r.w, r.h) || 0;
export function shouldReplace(next: IconRecord, prev: IconRecord): boolean {
  const rn = SOURCE_RANK[next.source] ?? 99, rp = SOURCE_RANK[prev.source] ?? 99, pn = pixels(next), pp = pixels(prev);
  if (rn < rp) return !(pn < 64 && pp >= 128);
  return rn === rp && (pn > pp * 1.2 || (!next.file.endsWith('.ico') && prev.file.endsWith('.ico')));
}
export async function syncIcons(agents: Agent[], opts: { dir: string; manifestPath: string; concurrency?: number; log?: (s: string) => void }): Promise<{ ok: number; failed: string[]; manifest: IconManifest }> {
  const log = opts.log ?? (() => {});
  await mkdir(opts.dir, { recursive: true });
  const prev = await readJsonOr<IconManifest>(opts.manifestPath, {}), has = (f: string) => exists(join(opts.dir, f));
  const results = await mapLimit(agents, opts.concurrency ?? 6, async (agent) => {
    try { let r = await resolveIcon(agent); if (!r) { await sleep(700); r = await resolveIcon(agent); } return { agent, r }; } catch { return { agent, r: null }; }
  });
  const manifest: IconManifest = {}, failed: string[] = [], keep = new Set<string>();
  for (const { agent, r } of results) {
    const old = prev[agent.slug];
    if (!r) { if (old && (await has(old.file))) { keep.add(old.file); manifest[agent.slug] = old; log(`  = ${old.file} (本轮抓取失败，沿用上一轮)`); continue; } failed.push(agent.slug); continue; }
    const hash = createHash('sha1').update(r.image.buf).digest('hex').slice(0, 8), file = `${agent.slug}.${hash}.${r.image.ext}`;
    const record: IconRecord = { file, source: r.source, w: r.image.w, h: r.image.h, url: r.url };
    if (old && (await has(old.file)) && !shouldReplace(record, old)) { keep.add(old.file); manifest[agent.slug] = old; if (old.file !== file) log(`  = ${old.file} (${old.source} 优于本轮的 ${record.source}，沿用旧图)`); continue; }
    keep.add(file); manifest[agent.slug] = record;
    const target = join(opts.dir, file);
    try { await readFile(target); } catch { await writeFile(target, r.image.buf); log(`  + ${file} (${r.source}${r.image.w ? ` ${r.image.w}x${r.image.h}` : ''})`); }
  }
  for (const f of await readdir(opts.dir)) { if (f.startsWith('.') || keep.has(f)) continue; await unlink(join(opts.dir, f)).catch(() => {}); log(`  - ${f}`); }
  const sorted = sortObj(manifest);
  await writeJson(opts.manifestPath, sorted);
  return { ok: Object.keys(sorted).length, failed, manifest: sorted };
}
