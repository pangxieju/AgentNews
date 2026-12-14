import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';
import type { IconManifest } from './icons.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const ICON_DIR = join(ROOT, 'packages', 'web', 'public', 'icons');
const strict = process.argv.includes('--strict');
type AgentRow = { slug: string; name: string; homepage?: string; oss_bucket?: string };
const doc = parseYaml(await readFile(join(ROOT, 'agents.yaml'), 'utf8')) as AgentRow[];
const manifest = JSON.parse(await readFile(join(ROOT, 'data', 'icons.json'), 'utf8')) as IconManifest;
const files = new Set(await readdir(ICON_DIR));
const byHash = new Map<string, string[]>();
for (const [slug, rec] of Object.entries(manifest)) {
  const hash = rec.file.split('.')[1] ?? rec.file;
  byHash.set(hash, [...(byHash.get(hash) ?? []), slug]);
}
const missing: string[] = [];
const suspicious: { slug: string; why: string }[] = [];
const rows: string[] = [];
for (const a of doc) {
  const rec = manifest[a.slug];
  if (!rec) {
    missing.push(a.slug);
    rows.push(`❌ ${a.slug.padEnd(22)} 缺图`);
    continue;
  }
  const flags: string[] = [];
  const fileOk = files.has(rec.file);
  if (!fileOk) flags.push('文件缺失');
  if (rec.source === 'github') flags.push('github头像');
  const min = Math.min(rec.w, rec.h);
  if (rec.file.endsWith('.ico')) flags.push('ico');
  else if (min > 0 && min < 64) flags.push(`低清${rec.w}x${rec.h}`);
  const dup = byHash.get(rec.file.split('.')[1] ?? '') ?? [];
  if (dup.length > 1) flags.push(`与${dup.filter((s) => s !== a.slug).join('/')}共用`);
  let size = 0;
  try {
    size = (await stat(join(ICON_DIR, rec.file))).size;
  } catch {
  }
  const dim = rec.w ? `${rec.w}x${rec.h}` : '矢量';
  const from = rec.url ? `  ← ${rec.url.replace(/^https?:\/\//, '').slice(0, 60)}` : '';
  rows.push(
    `${flags.length ? '⚠️' : '✅'} ${a.slug.padEnd(22)} ${rec.source.padEnd(10)} ${dim.padEnd(10)} ${String(Math.round(size / 1024)).padStart(4)}KB  ${rec.file}${flags.length ? `  ← ${flags.join(', ')}` : ''}`,
  );
  if (flags.length) suspicious.push({ slug: a.slug, why: flags.join(',') + (from ? `  ${from.trim()}` : '') });
}
console.log(rows.join('\n'));
const dupGroups = [...byHash.entries()].filter(([, slugs]) => slugs.length > 1);
console.log('\n── 汇总 ─────────────────────────────');
console.log(`agent 总数      ${doc.length}`);
console.log(`有图            ${Object.keys(manifest).length}`);
console.log(`缺图            ${missing.length}${missing.length ? ` → ${missing.join(', ')}` : ''}`);
console.log(`需人工核对      ${suspicious.length}`);
if (dupGroups.length) {
  console.log('\n共用同一张图（同一个组织 logo 的可能性高）：');
  for (const [, slugs] of dupGroups) console.log(`  ${slugs.join(', ')}`);
}
if (suspicious.length) {
  console.log('\n需人工核对（在 agents.yaml 里加 icon: 覆盖）：');
  for (const s of suspicious) console.log(`  ${s.slug.padEnd(22)} ${s.why}`);
}
const bySrc: Record<string, number> = {};
for (const rec of Object.values(manifest)) bySrc[rec.source] = (bySrc[rec.source] ?? 0) + 1;
console.log('\n来源分布：', Object.entries(bySrc).map(([k, v]) => `${k}=${v}`).join('  '));
if (strict && (missing.length || suspicious.length)) {
  console.error('\n[strict] 存在缺图或需人工核对的图标');
  process.exit(1);
}
