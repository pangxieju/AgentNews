/**
 * 同步 Bench 页用的 harness logo（来源：FrontierHarness Arena lite）。
 *
 *   pnpm bench:icons                    从 arena 拉取 lite.json 并下载全部 logo
 *   pnpm bench:icons -- --lite=./lite.json  用本地 lite.json（离线/固定版本）
 *
 * 产物：
 *   packages/web/public/icons/bench/<id>.<hash>.<ext>
 *   data/bench-icons.json  —— id → 文件名 / 展示名 / 品牌色 / 来源
 *
 * harness id 与 data/bench/latest.json 里的 agent id 对齐；Bench 页优先用这里的图标，
 * 再退回 agents.yaml 的图标，避免把评测 harness 混进正式收录榜。
 */
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const OUT_DIR = join(ROOT, 'packages', 'web', 'public', 'icons', 'bench');
const MANIFEST = join(ROOT, 'data', 'bench-icons.json');
const ARENA = 'https://arena.frontierharness.org';
const UA = 'AgentNews bench-icons (+https://github.com/pangxieju/AgentNews)';

type HarnessColor = string | { light?: string; dark?: string };

type Harness = {
  id: string;
  label: string;
  logo?: string;
  color?: HarnessColor;
  version?: string | null;
};

type BenchIconRecord = {
  file: string;
  label: string;
  color: HarnessColor | null;
  source: 'arena';
  url: string;
};

const liteArg = process.argv.find((a) => a.startsWith('--lite='));
let liteText: string;
if (liteArg) {
  liteText = await readFile(liteArg.slice('--lite='.length), 'utf8');
  console.log(`[bench-icons] 读本地 ${liteArg.slice('--lite='.length)}`);
} else {
  const res = await fetch(`${ARENA}/data/lite.json`, {
    headers: { 'User-Agent': UA, Accept: 'application/json' },
  });
  if (!res.ok) throw new Error(`lite.json ${res.status}`);
  liteText = await res.text();
  console.log(`[bench-icons] 读 ${ARENA}/data/lite.json`);
}

const lite = JSON.parse(liteText) as { harnesses?: Harness[] };
const harnesses = Array.isArray(lite.harnesses) ? lite.harnesses : [];
if (!harnesses.length) throw new Error('lite.json 里没有 harnesses');

function sniffExt(buf: Buffer): string | null {
  if (buf.length < 16) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 3).toString('ascii') === 'GIF') return 'gif';
  if (buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'webp';
  }
  const head = buf.subarray(0, 256).toString('utf8').trimStart().toLowerCase();
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return 'svg';
  return null;
}

await mkdir(OUT_DIR, { recursive: true });
const existing = new Set(await readdir(OUT_DIR));
const manifest: Record<string, BenchIconRecord> = {};

for (const h of harnesses) {
  if (!h.logo) {
    console.warn(`[bench-icons] ! ${h.id}: 无 logo 字段`);
    continue;
  }
  const url = /^https?:/i.test(h.logo) ? h.logo : `${ARENA}/static/${h.logo.replace(/^\.?\//, '')}`;
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'image/*,*/*;q=0.8' } });
  if (!res.ok) {
    console.warn(`[bench-icons] ! ${h.id}: ${res.status} ${url}`);
    continue;
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const ext = sniffExt(buf) ?? extname(new URL(url).pathname).slice(1).toLowerCase() ?? 'png';
  const hash = createHash('sha1').update(buf).digest('hex').slice(0, 8);
  const file = `${h.id}.${hash}.${ext}`;
  if (!existing.has(file)) await writeFile(join(OUT_DIR, file), buf);
  manifest[h.id] = {
    file,
    label: h.label || h.id,
    color: h.color ?? null,
    source: 'arena',
    url,
  };
  console.log(`[bench-icons] + ${h.id.padEnd(28)} ${file}`);
}

// 清掉不再被引用的旧图（hash 变化 / harness 下线）
const keep = new Set(Object.values(manifest).map((r) => r.file));
for (const f of existing) {
  if (!keep.has(f)) {
    await unlink(join(OUT_DIR, f)).catch(() => {});
    console.log(`[bench-icons] - ${f}`);
  }
}

const sorted: Record<string, BenchIconRecord> = {};
for (const k of Object.keys(manifest).sort()) sorted[k] = manifest[k]!;
await writeFile(MANIFEST, `${JSON.stringify(sorted, null, 2)}\n`);
console.log(`[bench-icons] 完成 ${Object.keys(sorted).length}/${harnesses.length} → ${MANIFEST}`);
