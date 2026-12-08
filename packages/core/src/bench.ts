/**
 * 能力评测（benchmark）统计引擎。
 *
 * 设计原则（对齐「不制造第一名」）：
 * - infra 错误不计分；timeout 仍计入（按判分结果）；reward-hack 的 pass 记为 fail。
 * - 每个 harness 的 pass rate 给 Wilson 95% 置信区间；同分并列，不给假名次。
 * - 成本口径：cost per task = 每任务平均成本（任务内先平均，再对任务平均）；
 *   cost per pass = cost per task / pass rate。时间同理。
 *
 * 输入是「trial 级」结果（一行一次尝试），这样才能重算任意模型/任务切片。
 */

export type Outcome = 'pass' | 'fail' | 'timeout' | 'infra';

export type BenchTrial = {
  task: string;
  agent: string;
  /** 模型/变体 id（用于分模型榜） */
  model: string;
  attempt: number;
  outcome: Outcome;
  /** reward hacking 标记：>0 且 outcome=pass → 记为 fail */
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
  /** Wilson 95% 置信区间 */
  ciLow: number;
  ciHigh: number;
  rank: number | null;
  /** 同分并列（与其它 agent 共享名次） */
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

/** Wilson 95% 置信区间（比正态近似在小样本更稳） */
export function wilson(pass: number, n: number, z = 1.96): [number, number] {
  if (n <= 0) return [0, 0];
  const p = pass / n;
  const denom = 1 + (z * z) / n;
  const center = p + (z * z) / (2 * n);
  const margin = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (center - margin) / denom), Math.min(1, (center + margin) / denom)];
}

/** 一次 trial 是否算「得分」：infra 不计分；reward-hack 的 pass 视为 fail */
export function isScored(t: BenchTrial): boolean {
  return t.outcome !== 'infra';
}

export function isPass(t: BenchTrial): boolean {
  return t.outcome === 'pass' && !(typeof t.flag === 'number' && t.flag > 0);
}

/** 逐任务统计（任务内先平均，跨任务再平均，避免任务难度差异被样本数带偏） */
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

/** 单个 agent（在一组模型上的汇总）的核心统计 */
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

/** 给一组 agent 排名（按 pass rate 降序，同分并列；返回原地写入 rank/tied） */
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

/**
 * 计算一张榜：给定 trials、要合并的模型集合、榜名。
 * 一个 agent 只有在「所有目标模型都有数据」时才进榜（与池化榜口径一致）。
 */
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
    // 池化榜：必须在每个目标模型上都有 trial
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

/** 全部榜单：All models（池化全部模型）+ 每个模型单独一张 */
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

/* ───────────────── Bench Index（AA 风格的综合能力指数） ───────────────── */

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
  /** 0–100，等于各模型榜 passRate 的等权平均 ×100 */
  index: number;
  ciLow: number;
  ciHigh: number;
  rank: number | null;
  tied: boolean;
  /** 参与合成的模型榜数量 */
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

/**
 * 综合能力指数。
 *
 * 口径：
 * - 组件 = 每个「单模型榜」的 pass rate（all 池化榜只用来补充成本/时间，不参与合成，
 *   否则池化榜会把同一批 trial 重复计入）；
 * - 指数 = 组件 pass rate 的等权平均 ×100；只有 1 个组件时就是该模型下的 score；
 * - CI = 把各组件 trial 合计后重算 Wilson，比「CI 求平均」更保守；
 * - 指数是 AgentNews 的观点，不是模型能力或 agent 能力的客观事实。
 */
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
