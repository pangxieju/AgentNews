import { join } from 'node:path';
import { type BenchBoard, type BenchIndex, buildBenchIndex } from '@agentnews/core';
import { readJsonOr, writeDated } from './lib.js';

type BenchFile = { generated_at: string; models: Array<{ id: string; label: string; pooled?: boolean }>; boards: BenchBoard[]; index?: BenchIndex };
export async function writeBenchHistory(dataDir: string, date: string): Promise<{ path: string; index: BenchIndex } | null> {
  const bench = await readJsonOr<BenchFile | null>(join(dataDir, 'bench', 'latest.json'), null);
  if (!bench?.boards?.length) return null;
  const index = bench.index ?? buildBenchIndex(bench.boards);
  const entries = index.entries.map((e) => ({
    agent: e.agent, label: e.label ?? e.agent, index: Math.round(e.index * 100) / 100, ciLow: Math.round(e.ciLow * 1e4) / 1e4, ciHigh: Math.round(e.ciHigh * 1e4) / 1e4, rank: e.rank, tied: e.tied,
    components: e.components.length, costPerTask: e.costPerTask == null ? null : Math.round(e.costPerTask * 1e4) / 1e4, timePerTask: e.timePerTask == null ? null : Math.round(e.timePerTask * 10) / 10, trials: e.trials,
  }));
  const path = await writeDated(join(dataDir, 'bench', 'history'), date, { date, generated_at: bench.generated_at ?? date, version: index.version, entries }, 'json', { newline: false });
  return { path, index };
}
