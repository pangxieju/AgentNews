import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeHardwareSnapshot } from './hardware.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
function isoDate(d = new Date()): string {
  const cn = new Date(d.getTime() + 8 * 3_600_000);
  return cn.toISOString().slice(0, 10);
}
const dateArg = process.argv.find((a) => a.startsWith('--date='))?.split('=')[1];
const date = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : isoDate();
const { path, snapshot } = await writeHardwareSnapshot(join(ROOT, 'data', 'hardware'), date);
const quoted = snapshot.models.filter((m) => m.quote != null);
const samples = quoted.reduce((s, m) => s + (m.quote?.count ?? 0), 0);
console.log(
  `[hardware] ${quoted.length}/${snapshot.models.length} models · ${samples} offers → ${path}`,
);
