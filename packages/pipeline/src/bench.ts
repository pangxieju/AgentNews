/**
 * 能力评测数据接入（bench）——把 trial 级结果聚合成前端可渲染的榜单。
 *
 * 用法：
 *   pnpm bench <trials.jsonl> [--source-name 自有评测] [--source-url ...]
 *   pnpm bench --from-arena-lite <lite.json>   # 导入公开 lite 数据集（同题可比/交叉校验）
 *
 * 输出的 data/bench/latest.json 含：models、boards（all + 每模型一张）、任务级明细。
 * trial 字段（JSONL 每行一个对象）：
 *   task, agent, model, attempt, outcome(pass|fail|timeout|infra 或 0|1|2|3),
 *   cost_usd, run_seconds, input_tokens, cached_tokens, flag
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type BenchTrial,
  buildBenchIndex,
  computeBoards,
  type Outcome,
} from '@agentnews/core';
import { parse } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA_DIR = join(ROOT, 'data');
const OUT_DIR = join(DATA_DIR, 'bench');
const AGENTS_YAML = join(ROOT, 'agents.yaml');

const OUTCOME_BY_CODE: Record<number, Outcome> = { 0: 'pass', 1: 'fail', 2: 'timeout', 3: 'infra' };

function toOutcome(v: unknown): Outcome {
  if (typeof v === 'number' && OUTCOME_BY_CODE[v]) return OUTCOME_BY_CODE[v];
  if (v === 'pass' || v === 'fail' || v === 'timeout' || v === 'infra') return v;
  return 'fail';
}

const numOrNull = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;

type RawTrial = Record<string, unknown>;

/** 把我们自定义的 JSONL 行规整成 BenchTrial */
function fromRow(r: RawTrial): BenchTrial {
  return {
    task: String(r.task ?? ''),
    agent: String(r.agent ?? r.harness ?? ''),
    model: String(r.model ?? 'default'),
    attempt: typeof r.attempt === 'number' ? r.attempt : 1,
    outcome: toOutcome(r.outcome),
    flag: typeof r.flag === 'number' ? r.flag : 0,
    costUsd: numOrNull(r.cost_usd ?? r.costUsd ?? r.cost),
    seconds: numOrNull(r.run_seconds ?? r.seconds),
    inputTokens: numOrNull(r.input_tokens ?? r.inputTokens),
    cachedTokens: numOrNull(r.cached_tokens ?? r.cachedTokens),
  };
}

/** 导入 Arena / Harbor 的 lite.json（trials 是数组的数组） */
function fromArenaLite(d: {
  tasks: string[];
  models: Array<{ id: string; label: string; pooled?: boolean }>;
  harnesses: Array<{ id: string; label: string }>;
  trial_fields: string[];
  trials: unknown[][];
}): { trials: BenchTrial[]; models: Array<{ id: string; label: string; pooled?: boolean }> } {
  const idx = Object.fromEntries(d.trial_fields.map((f, i) => [f, i]));
  const trials: BenchTrial[] = d.trials.map((row) => {
    const get = (f: string) => row[idx[f] ?? -1];
    return {
      task: d.tasks[Number(get('task'))]!,
      agent: d.harnesses[Number(get('harness'))]!.id,
      model: d.models[Number(get('model'))]!.id,
      attempt: Number(get('attempt')) || 1,
      outcome: toOutcome(get('outcome')),
      flag: Number(get('flag')) || 0,
      costUsd: numOrNull(get('cost_usd')),
      seconds: numOrNull(get('run_seconds')),
      inputTokens: numOrNull(get('input_tokens')),
      cachedTokens: numOrNull(get('cached_tokens')),
    };
  });
  return { trials, models: d.models.map((m) => ({ id: m.id, label: m.label, pooled: m.pooled })) };
}

async function readAgentLabels(): Promise<Record<string, string>> {
  try {
    const list = parse(await readFile(AGENTS_YAML, 'utf8')) as Array<{ slug?: string; name?: string }>;
    const out: Record<string, string> = {};
    for (const a of list ?? []) if (a.slug) out[a.slug] = a.name ?? a.slug;
    return out;
  } catch {
    return {};
  }
}

function argValue(argv: string[], flag: string): string | undefined {
  const i = argv.indexOf(flag);
  return i >= 0 ? argv[i + 1] : undefined;
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  let trials: BenchTrial[] = [];
  let models: Array<{ id: string; label: string; pooled?: boolean }> = [];
  let source = { kind: 'own', name: '自有评测', url: '' };

  const litePath = argValue(argv, '--from-arena-lite');
  if (litePath) {
    const raw = JSON.parse(await readFile(litePath, 'utf8')) as Parameters<typeof fromArenaLite>[0];
    const parsed = fromArenaLite(raw);
    trials = parsed.trials;
    models = parsed.models;
    source = {
      kind: 'imported',
      name: argValue(argv, '--source-name') ?? 'FrontierHarness Arena lite（公开数据集）',
      url: argValue(argv, '--source-url') ?? 'https://arena.frontierharness.org/',
    };
    console.log(`[bench] 导入 lite：${trials.length} trials · ${models.length} 模型`);
  } else {
    const input = argv.find((a) => !a.startsWith('--') && !argv[argv.indexOf(a) - 1]?.startsWith('--'));
    if (!input) {
      console.error('用法: pnpm bench <trials.jsonl> | --from-arena-lite <lite.json>');
      process.exit(1);
    }
    const text = await readFile(input, 'utf8');
    let rows: RawTrial[] = [];
    if (text.trim().startsWith('[')) {
      rows = JSON.parse(text) as RawTrial[];
    } else {
      rows = text
        .split('\n')
        .filter((l) => l.trim())
        .map((l) => JSON.parse(l) as RawTrial);
    }
    trials = rows.map(fromRow).filter((t) => t.agent && t.task);
    const modelIds = [...new Set(trials.map((t) => t.model))];
    models = modelIds.map((id) => ({ id, label: id === 'default' ? 'Default' : id }));
    source = {
      kind: 'own',
      name: argValue(argv, '--source-name') ?? '自有评测',
      url: argValue(argv, '--source-url') ?? '',
    };
    console.log(`[bench] 读入 ${trials.length} trials · ${models.length} 模型`);
  }

  const boards = computeBoards(trials, models);
  const labels = await readAgentLabels();
  for (const b of boards) {
    for (const a of b.agents) a.label = labels[a.agent] ?? a.label ?? a.agent;
  }

  const out = {
    generated_at: new Date().toISOString().slice(0, 10),
    source,
    models,
    boards,
    index: buildBenchIndex(boards),
  };
  await mkdir(OUT_DIR, { recursive: true });
  const path = join(OUT_DIR, 'latest.json');
  await writeFile(path, `${JSON.stringify(out, null, 2)}\n`);
  for (const b of boards) {
    const top = b.agents.slice(0, 3).map((a) => `${a.label} ${(a.passRate * 100).toFixed(1)}%`).join(' · ');
    console.log(`[bench] ${b.label}: ${b.agents.length} agents · ${b.trials} trials${top ? ` · 头部 ${top}` : ''}`);
  }
  console.log(`[bench] → ${path}`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
