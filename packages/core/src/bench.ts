export type Outcome = 'pass' | 'fail' | 'timeout' | 'infra';
export type BenchTrial = {
  task: string;
  agent: string;
  model: string;
  attempt: number;
  outcome: Outcome;
  flag?: number;
  costUsd?: number | null;
  seconds?: number | null;
  inputTokens?: number | null;
  cachedTokens?: number | null;
};
export type BenchTaskStat = {
  task: string;
  trials: number;
  passes: number;
  passRate: number | null;
  costUsd: number | null;
  seconds: number | null;
};
export type BenchAgentStat = {
  agent: string;
  label?: string;
  scored: number;
  passes: number;
  passRate: number;
  ciLow: number;
  ciHigh: number;
  rank: number | null;
  tied: boolean;
  costTotal: number | null;
  costPerTask: number | null;
  costPerPass: number | null;
  timePerTask: number | null;
  timePerPass: number | null;
  cacheHit: number | null;
  tasks: BenchTaskStat[];
};
export type BenchBoard = {
  model: string;
  label: string;
  tasks: string[];
  trials: number;
  agents: BenchAgentStat[];
};
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]): number | null => (xs.length ? sum(xs) / xs.length : null);
export function wilson(pass: number, n: number, z = 1.96): [number, number] {
  if (n <= 0) return [0, 0];
  const p = pass / n;
  const denom = 1 + (z * z) / n;
  const center = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (center - margin) / denom), Math.min(1, (center + margin) / denom)];
}
export function isScored(t: BenchTrial): boolean {
  return t.outcome !== 'infra';
}
export function isPass(t: BenchTrial): boolean {
  return t.outcome === 'pass' && !(typeof t.flag === 'number' && t.flag > 0);
}
function taskStats(trials: BenchTrial[]): BenchTaskStat[] {
  const byTask = new Map<string, BenchTrial[]>();
  for (const t of trials) {
    if (!isScored(t)) continue;
    if (!byTask.has(t.task)) byTask.set(t.task, []);
    byTask.get(t.task)!.push(t);
  }
  return [...byTask.entries()]
    .map(([task, ts]) => {
      const passes = ts.filter(isPass).length;
      const cost = mean(ts.map((t) => t.costUsd).filter((v): v is number => typeof v === 'number'));
      const secs = mean(ts.map((t) => t.seconds).filter((v): v is number => typeof v === 'number'));
      return {
        task,
        trials: ts.length,
        passes,
        passRate: ts.length ? passes / ts.length : null,
        costUsd: cost,
        seconds: secs,
      };
    })
    .sort((a, b) => a.task.localeCompare(b.task));
}
export function agentStat(agent: string, trials: BenchTrial[], label?: string): BenchAgentStat {
  const scored = trials.filter(isScored);
  const n = scored.length;
  const passes = scored.filter(isPass).length;
  const passRate = n ? passes / n : 0;
  const [ciLow, ciHigh] = wilson(passes, n);
  const tasks = taskStats(scored);
  const costTotal = n ? sum(scored.map((t) => (typeof t.costUsd === 'number' ? t.costUsd : 0))) : null;
  const taskCosts = tasks.map((t) => t.costUsd).filter((v): v is number => typeof v === 'number');
  const taskSecs = tasks.map((t) => t.seconds).filter((v): v is number => typeof v === 'number');
  const costPerTask = mean(taskCosts);
  const timePerTask = mean(taskSecs);
  const inputTok = sum(scored.map((t) => (typeof t.inputTokens === 'number' ? t.inputTokens : 0)));
  const cachedTok = sum(scored.map((t) => (typeof t.cachedTokens === 'number' ? t.cachedTokens : 0)));
  const cacheHit = inputTok > 0 ? cachedTok / inputTok : null;
  return {
    agent,
    label,
    scored: n,
    passes,
    passRate,
    ciLow,
    ciHigh,
    rank: null,
    tied: false,
    costTotal,
    costPerTask,
    costPerPass: costPerTask != null && passRate > 0 ? costPerTask / passRate : null,
    timePerTask,
    timePerPass: timePerTask != null && passRate > 0 ? timePerTask / passRate : null,
    cacheHit,
    tasks,
  };
}
export function assignRanks(agents: BenchAgentStat[]): void {
  const sorted = [...agents].sort((a, b) => b.passRate - a.passRate || a.agent.localeCompare(b.agent));
  const counts = new Map<number, number>();
  for (const a of sorted) {
    const key = Math.round(a.passRate * 1e6);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let prevKey: number | null = null;
  let prevRank = 0;
  sorted.forEach((a, i) => {
    const key = Math.round(a.passRate * 1e6);
    if (prevKey != null && key === prevKey) {
      a.rank = prevRank;
    } else {
      prevRank = i + 1;
      prevKey = key;
      a.rank = prevRank;
    }
    a.tied = (counts.get(key) ?? 0) > 1;
  });
}
export function computeBoard(
  trials: BenchTrial[],
  opts: { model: string; label: string; models: string[] },
): BenchBoard {
  const inModels = new Set(opts.models);
  const byAgent = new Map<string, BenchTrial[]>();
  for (const t of trials) {
    if (!inModels.has(t.model)) continue;
    if (!byAgent.has(t.agent)) byAgent.set(t.agent, []);
    byAgent.get(t.agent)!.push(t);
  }
  const agents: BenchAgentStat[] = [];
  for (const [agent, ts] of byAgent) {
    const modelsSeen = new Set(ts.filter(isScored).map((t) => t.model));
    if (modelsSeen.size < opts.models.length) continue;
    if (!ts.some(isScored)) continue;
    agents.push(agentStat(agent, ts));
  }
  assignRanks(agents);
  agents.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.agent.localeCompare(b.agent));
  const tasks = [...new Set(trials.filter((t) => inModels.has(t.model)).map((t) => t.task))].sort();
  return {
    model: opts.model,
    label: opts.label,
    tasks,
    trials: trials.filter((t) => inModels.has(t.model) && isScored(t)).length,
    agents,
  };
}
export function computeBoards(
  trials: BenchTrial[],
  models: Array<{ id: string; label: string; pooled?: boolean }>,
): BenchBoard[] {
  const pooled = models.filter((m) => m.pooled !== false).map((m) => m.id);
  const all = computeBoard(trials, {
    model: 'all',
    label: 'All models',
    models: pooled,
  });
  const perModel = models.map((m) =>
    computeBoard(trials, { model: m.id, label: m.label, models: [m.id] }),
  );
  return [all, ...perModel];
}
export const BENCH_INDEX_VERSION = 'bench-index-v1';
export type BenchIndexComponent = {
  model: string;
  label: string;
  passRate: number;
  scored: number;
  costPerPass: number | null;
  timePerPass: number | null;
};
export type BenchIndexEntry = {
  agent: string;
  label?: string;
  index: number;
  ciLow: number;
  ciHigh: number;
  rank: number | null;
  tied: boolean;
  components: BenchIndexComponent[];
  costPerTask: number | null;
  timePerTask: number | null;
  cacheHit: number | null;
  trials: number;
};
export type BenchIndex = {
  version: string;
  entries: BenchIndexEntry[];
};
export function buildBenchIndex(boards: BenchBoard[]): BenchIndex {
  const allBoard = boards.find((b) => b.model === 'all') ?? null;
  const componentBoards = boards.filter((b) => b.model !== 'all' && b.agents.length > 0);
  const useBoards = componentBoards.length > 0 ? componentBoards : boards;
  const allStatByAgent = new Map((allBoard?.agents ?? []).map((a) => [a.agent, a]));
  const byAgent = new Map<string, BenchIndexComponent[]>();
  for (const board of useBoards) {
    for (const a of board.agents) {
      const list = byAgent.get(a.agent) ?? [];
      list.push({
        model: board.model,
        label: board.label,
        passRate: a.passRate,
        scored: a.scored,
        costPerPass: a.costPerPass,
        timePerPass: a.timePerPass,
      });
      byAgent.set(a.agent, list);
    }
  }
  const entries: BenchIndexEntry[] = [];
  for (const [agent, components] of byAgent) {
    const n = components.length;
    const index = (components.reduce((s, c) => s + c.passRate, 0) / n) * 100;
    const trials = components.reduce((s, c) => s + c.scored, 0);
    const passes = components.reduce((s, c) => s + c.passRate * c.scored, 0);
    const [ciLow, ciHigh] = wilson(passes, trials);
    const allStat = allStatByAgent.get(agent);
    const weighted = (key: 'costPerPass' | 'timePerPass'): number | null => {
      const vals = components.filter((c) => typeof c[key] === 'number') as Array<
        BenchIndexComponent & Record<typeof key, number>
      >;
      if (vals.length === 0) return null;
      const totalScored = vals.reduce((s, c) => s + c.scored, 0);
      if (totalScored <= 0) return null;
      return vals.reduce((s, c) => s + c[key] * c.scored, 0) / totalScored;
    };
    const costPerTask =
      allStat?.costPerTask ??
      (() => {
        const c = weighted('costPerPass');
        const rate = components.reduce((s, x) => s + x.passRate, 0) / n;
        return c != null && rate > 0 ? c * rate : c;
      })();
    entries.push({
      agent,
      label: allStat?.label,
      index,
      ciLow,
      ciHigh,
      rank: null,
      tied: false,
      components,
      costPerTask,
      timePerTask: allStat?.timePerTask ?? weighted('timePerPass'),
      cacheHit: allStat?.cacheHit ?? null,
      trials,
    });
  }
  entries.sort((a, b) => b.index - a.index || a.agent.localeCompare(b.agent));
  let prevKey: number | null = null;
  let prevRank = 0;
  const keyOf = (e: BenchIndexEntry) => Math.round(e.index * 1e4);
  const counts = new Map<number, number>();
  for (const e of entries) counts.set(keyOf(e), (counts.get(keyOf(e)) ?? 0) + 1);
  entries.forEach((e, i) => {
    const key = keyOf(e);
    if (prevKey != null && key === prevKey) {
      e.rank = prevRank;
    } else {
      prevRank = i + 1;
      prevKey = key;
      e.rank = prevRank;
    }
    e.tied = (counts.get(key) ?? 0) > 1;
  });
  return { version: BENCH_INDEX_VERSION, entries };
}
