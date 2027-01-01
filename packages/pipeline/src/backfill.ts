import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { effectiveInstalls, type ScoreRow } from '@agentnews/core';
import { cli, DATA_DIR, finite, readSnapshotMetrics, shiftDate, str, writeJson } from './lib.js';

const SCORES_DIR = join(DATA_DIR, 'scores');
type ScoreFile = { date: string; version: string; rows: ScoreRow[] };
async function main(): Promise<void> {
  const files = (await readdir(SCORES_DIR)).filter((f) => f.endsWith('.json')).sort();
  if (files.length === 0) return console.log('[backfill] data/scores 为空，跳过');
  for (const f of files) {
    const path = join(SCORES_DIR, f), score = JSON.parse(await readFile(path, 'utf8')) as ScoreFile, date = score.date ?? f.slice(0, 10);
    const snaps = new Map(await Promise.all([1, 7, 30].map(async (d) => [d, await readSnapshotMetrics(join(DATA_DIR, 'snapshots'), shiftDate(date, -d))] as const)));
    const today = await readSnapshotMetrics(join(DATA_DIR, 'snapshots'), date);
    let patched = 0;
    for (const row of score.rows) {
      const m = today?.[row.slug]; if (!m) continue;
      const before = JSON.stringify(row.metrics);
      row.metrics.last_commit = str(m.last_commit); row.metrics.open_issues = finite(m.open_issues); row.metrics.repo_created = str(m.repo_created);
      for (const [key, days] of [['installs_1d_ago', 1], ['installs_7d_ago', 7], ['installs_30d_ago', 30]] as const) { const snap = snaps.get(days)?.[row.slug as string]; row.metrics[key] = snap ? effectiveInstalls(snap) : null; }
      if (JSON.stringify(row.metrics) !== before) patched++;
    }
    await writeJson(path, score);
    console.log(`[backfill] ${date}: ${patched}/${score.rows.length} 行补字段（参考快照 t-1 ${snaps.get(1) ? '有' : '无'} · t-7 ${snaps.get(7) ? '有' : '无'} · t-30 ${snaps.get(30) ? '有' : '无'}）`);
  }
}
cli(main);
