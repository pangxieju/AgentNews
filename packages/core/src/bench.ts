export type Outcome = 'pass' | 'fail' | 'timeout' | 'infra';
export type BenchTrial = {
  task: string; agent: string; model: string; attempt: number; outcome: Outcome; flag?: number; costUsd?: number | null; seconds?: number | null;
  inputTokens?: number | null; cachedTokens?: number | null;
};
export type BenchTaskStat = { task: string; trials: number; passes: number; passRate: number | null; costUsd: number | null; seconds: number | null };
export type BenchAgentStat = {
  agent: string; label?: string; scored: number; passes: number; passRate: number; ciLow: number; ciHigh: number; rank: number | null;
  tied: boolean; costTotal: number | null; costPerTask: number | null; costPerPass: number | null; timePerTask: number | null; timePerPass: number | null; cacheHit: number | null; tasks: BenchTaskStat[];
};
export type BenchBoard = { model: string; label: string; tasks: string[]; trials: number; agents: BenchAgentStat[] };
const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const mean = (xs: number[]): number | null => (xs.length ? sum(xs) / xs.length : null);
const meanOf = (ts: BenchTrial[], key: 'costUsd' | 'seconds'): number | null => mean(ts.map((t) => t[key]).filter((v): v is number => typeof v === 'number'));
const sumNum = (ts: BenchTrial[], key: 'costUsd' | 'inputTokens' | 'cachedTokens'): number => sum(ts.map((t) => (typeof t[key] === 'number' ? t[key] : 0)));
function groupBy<T>(items: T[], key: (x: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const x of items) {
    const k = key(x), list = out.get(k);
    if (list) list.push(x);
    else out.set(k, [x]);
  }
  return out;
}
export function wilson(pass: number, n: number, z = 1.96): [number, number] {
  if (n <= 0) return [0, 0];
  const p = pass / n, denom = 1 + (z * z) / n, center = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (center - margin) / denom), Math.min(1, (center + margin) / denom)];
}
export function isScored(t: BenchTrial): boolean { return t.outcome !== 'infra'; }
export function isPass(t: BenchTrial): boolean { return t.outcome === 'pass' && !(typeof t.flag === 'number' && t.flag > 0); }
function taskStats(trials: BenchTrial[]): BenchTaskStat[] {
  return [...groupBy(trials.filter(isScored), (t) => t.task).entries()]
    .map(([task, ts]) => {
      const passes = ts.filter(isPass).length;
      return { task, trials: ts.length, passes, passRate: ts.length ? passes / ts.length : null, costUsd: meanOf(ts, 'costUsd'), seconds: meanOf(ts, 'seconds') };
    })
    .sort((a, b) => a.task.localeCompare(b.task));
}
export function agentStat(agent: string, trials: BenchTrial[], label?: string): BenchAgentStat {
  const scored = trials.filter(isScored), n = scored.length, passes = scored.filter(isPass).length;
  const passRate = n ? passes / n : 0;
  const [ciLow, ciHigh] = wilson(passes, n);
  const tasks = taskStats(scored);
  const costTotal = n ? sumNum(scored, 'costUsd') : null;
  const costPerTask = mean(tasks.map((t) => t.costUsd).filter((v): v is number => typeof v === 'number'));
  const timePerTask = mean(tasks.map((t) => t.seconds).filter((v): v is number => typeof v === 'number'));
  const inputTok = sumNum(scored, 'inputTokens'), cachedTok = sumNum(scored, 'cachedTokens');
  return {
    agent, label, scored: n, passes, passRate, ciLow, ciHigh, rank: null, tied: false, costTotal, costPerTask,
    costPerPass: costPerTask != null && passRate > 0 ? costPerTask / passRate : null, timePerTask,
    timePerPass: timePerTask != null && passRate > 0 ? timePerTask / passRate : null,
    cacheHit: inputTok > 0 ? cachedTok / inputTok : null, tasks,
  };
}
function setRanks<T>(sorted: T[], keyOf: (x: T) => number, set: (x: T, rank: number, tied: boolean) => void): void {
  const counts = new Map<number, number>();
  for (const x of sorted) { const k = keyOf(x); counts.set(k, (counts.get(k) ?? 0) + 1); }
  let prevKey: number | null = null, prevRank = 0;
  sorted.forEach((x, i) => {
    const key = keyOf(x), tied = (counts.get(key) ?? 0) > 1;
    if (prevKey != null && key === prevKey) set(x, prevRank, tied);
    else { prevRank = i + 1; prevKey = key; set(x, prevRank, tied); }
  });
}
export function assignRanks(agents: BenchAgentStat[]): void {
  const sorted = [...agents].sort((a, b) => b.passRate - a.passRate || a.agent.localeCompare(b.agent));
  setRanks(sorted, (a) => Math.round(a.passRate * 1e6), (a, rank, tied) => { a.rank = rank; a.tied = tied; });
}
export function computeBoard(trials: BenchTrial[], opts: { model: string; label: string; models: string[] }): BenchBoard {
  const inModels = new Set(opts.models), scoped = trials.filter((t) => inModels.has(t.model));
  const agents: BenchAgentStat[] = [];
  for (const [agent, ts] of groupBy(scoped, (t) => t.agent)) {
    const modelsSeen = new Set(ts.filter(isScored).map((t) => t.model));
    if (modelsSeen.size < opts.models.length || !ts.some(isScored)) continue;
    agents.push(agentStat(agent, ts));
  }
  assignRanks(agents);
  agents.sort((a, b) => (a.rank ?? 1e9) - (b.rank ?? 1e9) || a.agent.localeCompare(b.agent));
  return { model: opts.model, label: opts.label, tasks: [...new Set(scoped.map((t) => t.task))].sort(), trials: scoped.filter(isScored).length, agents };
}
export function computeBoards(trials: BenchTrial[], models: Array<{ id: string; label: string; pooled?: boolean }>): BenchBoard[] {
  const pooled = models.filter((m) => m.pooled !== false).map((m) => m.id);
  const all = computeBoard(trials, { model: 'all', label: 'All models', models: pooled });
  return [all, ...models.map((m) => computeBoard(trials, { model: m.id, label: m.label, models: [m.id] }))];
}
export const BENCH_INDEX_VERSION = 'bench-index-v1';
export type BenchIndexComponent = { model: string; label: string; passRate: number; scored: number; costPerPass: number | null; timePerPass: number | null };
export type BenchIndexEntry = {
  agent: string; label?: string; index: number; ciLow: number; ciHigh: number; rank: number | null; tied: boolean; components: BenchIndexComponent[];
  costPerTask: number | null; timePerTask: number | null; cacheHit: number | null; trials: number;
};
export type BenchIndex = { version: string; entries: BenchIndexEntry[] };
export function buildBenchIndex(boards: BenchBoard[]): BenchIndex {
  const allBoard = boards.find((b) => b.model === 'all') ?? null;
  const componentBoards = boards.filter((b) => b.model !== 'all' && b.agents.length > 0);
  const useBoards = componentBoards.length > 0 ? componentBoards : boards;
  const allStatByAgent = new Map((allBoard?.agents ?? []).map((a) => [a.agent, a]));
  const byAgent = new Map<string, BenchIndexComponent[]>();
  for (const board of useBoards) {
    for (const a of board.agents) {
      const list = byAgent.get(a.agent) ?? [];
      list.push({ model: board.model, label: board.label, passRate: a.passRate, scored: a.scored, costPerPass: a.costPerPass, timePerPass: a.timePerPass });
      byAgent.set(a.agent, list);
    }
  }
  const entries: BenchIndexEntry[] = [];
  for (const [agent, components] of byAgent) {
    const n = components.length;
    const trials = components.reduce((s, c) => s + c.scored, 0);
    const passes = components.reduce((s, c) => s + c.passRate * c.scored, 0);
    const [ciLow, ciHigh] = wilson(passes, trials);
    const allStat = allStatByAgent.get(agent);
    const weighted = (key: 'costPerPass' | 'timePerPass'): number | null => {
      const vals = components.filter((c) => typeof c[key] === 'number') as Array<BenchIndexComponent & Record<typeof key, number>>;
      if (!vals.length) return null;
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
      agent, label: allStat?.label, index: (components.reduce((s, c) => s + c.passRate, 0) / n) * 100, ciLow, ciHigh, rank: null, tied: false, components,
      costPerTask, timePerTask: allStat?.timePerTask ?? weighted('timePerPass'), cacheHit: allStat?.cacheHit ?? null, trials,
    });
  }
  entries.sort((a, b) => b.index - a.index || a.agent.localeCompare(b.agent));
  setRanks(entries, (e) => Math.round(e.index * 1e4), (e, rank, tied) => { e.rank = rank; e.tied = tied; });
  return { version: BENCH_INDEX_VERSION, entries };
}
