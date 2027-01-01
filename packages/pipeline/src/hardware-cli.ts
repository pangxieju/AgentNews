import { join } from 'node:path';
import { writeHardwareSnapshot } from './hardware.js';
import { argValue, beijingDate, ROOT } from './lib.js';

const dateArg = argValue(process.argv, 'date'), date = dateArg && /^\d{4}-\d{2}-\d{2}$/.test(dateArg) ? dateArg : beijingDate();
const { path, snapshot } = await writeHardwareSnapshot(join(ROOT, 'data', 'hardware'), date);
const quoted = snapshot.models.filter((m) => m.quote != null), samples = quoted.reduce((s, m) => s + (m.quote?.count ?? 0), 0);
console.log(`[hardware] ${quoted.length}/${snapshot.models.length} models · ${samples} offers → ${path}`);
