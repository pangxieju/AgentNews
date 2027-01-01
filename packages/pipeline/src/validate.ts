import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AgentsFileSchema } from '@agentnews/core';
import { parse } from 'yaml';
import { ROOT } from './lib.js';

const result = AgentsFileSchema.safeParse(parse(readFileSync(join(ROOT, 'agents.yaml'), 'utf8')));
if (!result.success) {
  console.error('✗ agents.yaml 校验失败：');
  for (const issue of result.error.issues) console.error(`  - ${issue.path.join('.') || '(root)'}: ${issue.message}`);
  process.exit(1);
}
const agents = result.data;
const countBy = (key: 'form' | 'oss_bucket') => { const m = new Map<string, number>(); for (const a of agents) m.set(a[key], (m.get(a[key]) ?? 0) + 1); return Object.fromEntries(m); };
console.log(`✓ agents.yaml 校验通过：${agents.length} 个 agent`);
console.log('  形态分布:', countBy('form'));
console.log('  开源分布:', countBy('oss_bucket'));
const warnings: string[] = [];
for (const a of agents) {
  if (!a.homepage) warnings.push(`${a.slug}: 缺少 homepage`);
  const kinds = new Set(a.sources.map((s) => s.kind));
  if (kinds.size === 1 && kinds.has('manual')) warnings.push(`${a.slug}: 仅 manual 渠道，无可用指标（L3 收录区）`);
  if (a.oss_bucket === 'open' && !kinds.has('github')) warnings.push(`${a.slug}: 开源但无 GitHub 渠道`);
  if (a.oss_bucket === 'open' && a.license_id === 'unknown') warnings.push(`${a.slug}: License 未确认`);
}
if (warnings.length) { console.log(`\n⚠ ${warnings.length} 条警告：`); for (const w of warnings) console.log(`  - ${w}`); }
try {
  const plans = (parse(readFileSync(join(ROOT, 'data', 'plans.yml'), 'utf8')) ?? []) as Array<{ slug?: string; confidence?: string; price_monthly?: number | null; checked_at?: string }>;
  const seen = new Set<string>(), issues: string[] = [];
  for (const p of plans) {
    if (!p.slug) issues.push('存在缺少 slug 的条目'); else if (seen.has(p.slug)) issues.push(`${p.slug}: slug 重复`); else seen.add(p.slug);
    if (p.confidence !== 'verified' && p.confidence !== 'candidate') issues.push(`${p.slug}: confidence 必须是 verified 或 candidate`);
    if (p.confidence !== 'verified' && p.price_monthly != null) issues.push(`${p.slug}: 未核验条目不得带价格数字`);
    if (p.confidence === 'verified' && !p.checked_at) issues.push(`${p.slug}: 已核验条目必须写 checked_at`);
  }
  if (issues.length) { console.error('✗ data/plans.yml 校验失败：'); for (const i of issues) console.error(`  - ${i}`); process.exit(1); }
  console.log(`✓ data/plans.yml 校验通过：${plans.length} 条（核验 ${plans.filter((p) => p.confidence === 'verified').length}）`);
} catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; console.log('· data/plans.yml 不存在，跳过定价校验'); }
