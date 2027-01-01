import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type BenchTrial, buildBenchIndex, computeBoards, type Outcome } from '@agentnews/core';
import { parse } from 'yaml';
import { argValue, cli, DATA_DIR, finite, ROOT, writeJson } from './lib.js';

const OUT_DIR = join(DATA_DIR, 'bench');
const OUTCOME_BY_CODE: Record<number, Outcome> = { 0: 'pass', 1: 'fail', 2: 'timeout', 3: 'infra' };
function toOutcome(v: unknown): Outcome {
  if (typeof v === 'number' && OUTCOME_BY_CODE[v]) return OUTCOME_BY_CODE[v]!;
  return v === 'pass' || v === 'fail' || v === 'timeout' || v === 'infra' ? v : 'fail';
}
type RawTrial = Record<string, unknown>;
function fromRow(r: RawTrial): BenchTrial {
  return {
    task: String(r.task ?? ''), agent: String(r.agent ?? r.harness ?? ''), model: String(r.model ?? 'default'),
    attempt: typeof r.attempt === 'number' ? r.attempt : 1, outcome: toOutcome(r.outcome),
    flag: typeof r.flag === 'number' ? r.flag : 0, costUsd: finite(r.cost_usd ?? r.costUsd ?? r.cost),
    seconds: finite(r.run_seconds ?? r.seconds), inputTokens: finite(r.input_tokens ?? r.inputTokens), cachedTokens: finite(r.cached_tokens ?? r.cachedTokens),
  };
}
type Lite = { tasks: string[]; models: Array<{ id: string; label: string; pooled?: boolean }>; harnesses: Array<{ id: string; label: string }>; trial_fields: string[]; trials: unknown[][] };
function fromArenaLite(d: Lite): { trials: BenchTrial[]; models: Lite['models'] } {
  const idx = Object.fromEntries(d.trial_fields.map((f, i) => [f, i])), get = (row: unknown[], f: string) => row[idx[f] ?? -1];
  const trials: BenchTrial[] = d.trials.map((row) => ({
    task: d.tasks[Number(get(row, 'task'))]!, agent: d.harnesses[Number(get(row, 'harness'))]!.id, model: d.models[Number(get(row, 'model'))]!.id,
    attempt: Number(get(row, 'attempt')) || 1, outcome: toOutcome(get(row, 'outcome')), flag: Number(get(row, 'flag')) || 0,
    costUsd: finite(get(row, 'cost_usd')), seconds: finite(get(row, 'run_seconds')), inputTokens: finite(get(row, 'input_tokens')), cachedTokens: finite(get(row, 'cached_tokens')),
  }));
  return { trials, models: d.models.map((m) => ({ id: m.id, label: m.label, pooled: m.pooled })) };
}
async function readAgentLabels(): Promise<Record<string, string>> {
  try {
    const list = parse(await readFile(join(ROOT, 'agents.yaml'), 'utf8')) as Array<{ slug?: string; name?: string }>, out: Record<string, string> = {};
    for (const a of list ?? []) if (a.slug) out[a.slug] = a.name ?? a.slug;
    return out;
  } catch { return {}; }
}
async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  let trials: BenchTrial[] = [], models: Lite['models'] = [], source = { kind: 'own', name: '自有评测', url: '' };
  const litePath = argValue(argv, 'from-arena-lite');
  if (litePath) {
    const parsed = fromArenaLite(JSON.parse(await readFile(litePath, 'utf8')) as Lite);
    trials = parsed.trials; models = parsed.models;
    source = { kind: 'imported', name: argValue(argv, 'source-name') ?? 'FrontierHarness Arena lite（公开数据集）', url: argValue(argv, 'source-url') ?? 'https://arena.frontierharness.org/' };
    console.log(`[bench] 导入 lite：${trials.length} trials · ${models.length} 模型`);
  } else {
    const input = argv.find((a) => !a.startsWith('--') && !argv[argv.indexOf(a) - 1]?.startsWith('--'));
    if (!input) { console.error('用法: pnpm bench <trials.jsonl> | --from-arena-lite <lite.json>'); process.exit(1); }
    const text = await readFile(input, 'utf8');
    const rows: RawTrial[] = text.trim().startsWith('[') ? (JSON.parse(text) as RawTrial[]) : text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l) as RawTrial);
    trials = rows.map(fromRow).filter((t) => t.agent && t.task);
    models = [...new Set(trials.map((t) => t.model))].map((id) => ({ id, label: id === 'default' ? 'Default' : id }));
    source = { kind: 'own', name: argValue(argv, 'source-name') ?? '自有评测', url: argValue(argv, 'source-url') ?? '' };
    console.log(`[bench] 读入 ${trials.length} trials · ${models.length} 模型`);
  }
  const boards = computeBoards(trials, models), labels = await readAgentLabels();
  for (const b of boards) for (const a of b.agents) a.label = labels[a.agent] ?? a.label ?? a.agent;
  const out = { generated_at: new Date().toISOString().slice(0, 10), source, models, boards, index: buildBenchIndex(boards) };
  await mkdir(OUT_DIR, { recursive: true });
  const path = join(OUT_DIR, 'latest.json');
  await writeJson(path, out);
  for (const b of boards) { const top = b.agents.slice(0, 3).map((a) => `${a.label} ${(a.passRate * 100).toFixed(1)}%`).join(' · '); console.log(`[bench] ${b.label}: ${b.agents.length} agents · ${b.trials} trials${top ? ` · 头部 ${top}` : ''}`); }
  console.log(`[bench] → ${path}`);
}
cli(main);
