/**
 * Bench 指数历史（每日一份）。
 *
 * 为什么需要：AA 的「前沿随时间」依赖同一口径的连续快照。我们的 bench 数据
 * 只在跑 `pnpm bench` 时变，但每日仍应留一条指数记录，才能画出时间线。
 *
 * 文件：data/bench/history/YYYY-MM-DD.json
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  type BenchBoard,
  type BenchIndex,
  buildBenchIndex,
} from '@agentnews/core';

type BenchFile = {
  generated_at: string;
  models: Array<{ id: string; label: string; pooled?: boolean }>;
  boards: BenchBoard[];
  index?: BenchIndex;
};

export async function writeBenchHistory(
  dataDir: string,
  date: string,
): Promise<{ path: string; index: BenchIndex } | null> {
  let raw: string;
  try {
    raw = await readFile(join(dataDir, 'bench', 'latest.json'), 'utf8');
  } catch {
    return null;
  }
  const bench = JSON.parse(raw) as BenchFile;
  if (!bench.boards?.length) return null;
  const index = bench.index ?? buildBenchIndex(bench.boards);
  // 只留前沿需要的字段：28 个 agent × 5 组件全量落盘会让仓库每天多 40KB
  const entries = index.entries.map((e) => ({
    agent: e.agent,
    label: e.label ?? e.agent,
    index: Math.round(e.index * 100) / 100,
    ciLow: Math.round(e.ciLow * 1e4) / 1e4,
    ciHigh: Math.round(e.ciHigh * 1e4) / 1e4,
    rank: e.rank,
    tied: e.tied,
    components: e.components.length,
    costPerTask: e.costPerTask == null ? null : Math.round(e.costPerTask * 1e4) / 1e4,
    timePerTask: e.timePerTask == null ? null : Math.round(e.timePerTask * 10) / 10,
    trials: e.trials,
  }));
  const out = {
    date,
    generated_at: bench.generated_at ?? date,
    version: index.version,
    entries,
  };
  const dir = join(dataDir, 'bench', 'history');
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${date}.json`);
  await writeFile(path, JSON.stringify(out, null, 2));
  return { path, index };
}
