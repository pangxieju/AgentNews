import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { argValue, ROOT, sortObj, writeJson } from './lib.js';

const OUT_DIR = join(ROOT, 'packages', 'web', 'public', 'icons', 'bench'), MANIFEST = join(ROOT, 'data', 'bench-icons.json');
const ARENA = 'https://arena.frontierharness.org', UA = 'AgentNews bench-icons (+https://github.com/pangxieju/AgentNews)';
type HarnessColor = string | { light?: string; dark?: string };
type Harness = { id: string; label: string; logo?: string; color?: HarnessColor; version?: string | null };
type BenchIconRecord = { file: string; label: string; color: HarnessColor | null; source: 'arena'; url: string };
const litePath = argValue(process.argv, 'lite');
let liteText: string;
if (litePath) { liteText = await readFile(litePath, 'utf8'); console.log(`[bench-icons] 读本地 ${litePath}`); } else {
  const res = await fetch(`${ARENA}/data/lite.json`, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) throw new Error(`lite.json ${res.status}`);
  liteText = await res.text(); console.log(`[bench-icons] 读 ${ARENA}/data/lite.json`);
}
const lite = JSON.parse(liteText) as { harnesses?: Harness[] }, harnesses = Array.isArray(lite.harnesses) ? lite.harnesses : [];
if (!harnesses.length) throw new Error('lite.json 里没有 harnesses');
function sniffExt(buf: Buffer): string | null {
  if (buf.length < 16) return null;
  const a = (x: number, y: number) => buf.subarray(x, y).toString('ascii');
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (a(0, 3) === 'GIF') return 'gif';
  if (a(0, 4) === 'RIFF' && a(8, 12) === 'WEBP') return 'webp';
  const head = buf.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  return head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg')) ? 'svg' : null;
}
await mkdir(OUT_DIR, { recursive: true });
const existing = new Set(await readdir(OUT_DIR)), manifest: Record<string, BenchIconRecord> = {};
for (const h of harnesses) {
  if (!h.logo) { console.warn(`[bench-icons] ! ${h.id}: 无 logo 字段`); continue; }
  const url = /^https?:/i.test(h.logo) ? h.logo : `${ARENA}/static/${h.logo.replace(/^\.?\//, '')}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' } });
  if (!res.ok) { console.warn(`[bench-icons] ! ${h.id}: ${res.status} ${url}`); continue; }
  const buf = Buffer.from(await res.arrayBuffer()), ext = sniffExt(buf) ?? extname(new URL(url).pathname).slice(1).toLowerCase() ?? 'png';
  const hash = createHash('sha1').update(buf).digest('hex').slice(0, 8), file = `${h.id}.${hash}.${ext}`;
  if (!existing.has(file)) await writeFile(join(OUT_DIR, file), buf);
  manifest[h.id] = { file, label: h.label || h.id, color: h.color ?? null, source: 'arena', url };
  console.log(`[bench-icons] + ${h.id.padEnd(28)} ${file}`);
}
const keep = new Set(Object.values(manifest).map((r) => r.file));
for (const f of existing) { if (keep.has(f)) continue; await unlink(join(OUT_DIR, f)).catch(() => {}); console.log(`[bench-icons] - ${f}`); }
const sorted = sortObj(manifest);
await writeJson(MANIFEST, sorted);
console.log(`[bench-icons] 完成 ${Object.keys(sorted).length}/${harnesses.length} → ${MANIFEST}`);
