import { describe, expect, it } from 'vitest';
import {
  agentStat,
  assignRanks,
  type BenchTrial,
  buildBenchIndex,
  computeBoard,
  computeBoards,
  isPass,
  wilson,
} from '../bench.js';

const t = (
  agent: string,
  task: string,
  outcome: BenchTrial['outcome'],
  extra: Partial<BenchTrial> = {},
): BenchTrial => ({ agent, task, model: 'm1', attempt: 1, outcome, ...extra });

describe('wilson', () => {
  it('区间包含点估计且 ∈[0,1]', () => {
    const [lo, hi] = wilson(412, 500);
    expect(lo).toBeLessThan(0.824);
    expect(hi).toBeGreaterThan(0.824);
    expect(lo).toBeGreaterThanOrEqual(0);
    expect(hi).toBeLessThanOrEqual(1);
  });
  it('n=0 → [0,0]', () => {
    expect(wilson(0, 0)).toEqual([0, 0]);
  });
});

describe('isPass（reward hack 记为 fail）', () => {
  it('flag>0 的 pass 不算 pass', () => {
    expect(isPass(t('a', 'x', 'pass'))).toBe(true);
    expect(isPass(t('a', 'x', 'pass', { flag: 1 }))).toBe(false);
    expect(isPass(t('a', 'x', 'timeout'))).toBe(false);
  });
});

describe('agentStat', () => {
  const trials: BenchTrial[] = [
    t('a', 'x', 'pass', { costUsd: 0.2, seconds: 100, inputTokens: 100, cachedTokens: 50 }),
    t('a', 'x', 'fail', { costUsd: 0.2, seconds: 100 }),
    t('a', 'y', 'pass', { costUsd: 0.4, seconds: 200 }),
    t('a', 'y', 'infra', { costUsd: 0.9, seconds: 999 }), // infra 不计分、不计成本
  ];
  it('infra 不计分，pass rate 只算 scored trials', () => {
    const s = agentStat('a', trials);
    expect(s.scored).toBe(3);
    expect(s.passes).toBe(2);
    expect(s.passRate).toBeCloseTo(2 / 3, 5);
  });
  it('cost per task = 任务内平均再跨任务平均；cost per pass = /passRate', () => {
    const s = agentStat('a', trials);
    // task x: (0.2+0.2)/2=0.2 ; task y: 0.4/1=0.4 ; 跨任务 (0.2+0.4)/2=0.3
    expect(s.costPerTask).toBeCloseTo(0.3, 5);
    expect(s.costPerPass).toBeCloseTo(0.3 / (2 / 3), 5);
  });
  it('cache hit = cached/input', () => {
    const s = agentStat('a', trials);
    expect(s.cacheHit).toBeCloseTo(0.5, 5);
  });
});

describe('assignRanks（并列）', () => {
  it('同分并列 1,1,3', () => {
    const base = (agent: string, passes: number, n: number) => {
      const trials: BenchTrial[] = [];
      for (let i = 0; i < n; i++) trials.push(t(agent, `task${i}`, i < passes ? 'pass' : 'fail'));
      return agentStat(agent, trials);
    };
    const a = base('a', 10, 10);
    const b = base('b', 10, 10);
    const c = base('c', 5, 10);
    assignRanks([a, b, c]);
    expect(a.rank).toBe(1);
    expect(b.rank).toBe(1);
    expect(c.rank).toBe(3);
    expect(a.tied).toBe(true);
    expect(c.tied).toBe(false);
  });
});

describe('computeBoard', () => {
  it('池化榜要求覆盖所有模型', () => {
    const trials: BenchTrial[] = [
      t('a', 'x', 'pass', { model: 'm1' }),
      t('a', 'x', 'pass', { model: 'm2' }),
      t('b', 'x', 'pass', { model: 'm1' }),
    ];
    const board = computeBoard(trials, { model: 'all', label: 'All', models: ['m1', 'm2'] });
    const names = board.agents.map((x) => x.agent);
    expect(names).toContain('a');
    expect(names).not.toContain('b'); // 缺 m2，被排除
  });
});

describe('buildBenchIndex', () => {
  it('各模型榜 pass rate 等权平均，池化榜只补成本/时间', () => {
    const trials: BenchTrial[] = [
      t('a', 'x', 'pass', { model: 'm1' }),
      t('a', 'x', 'pass', { model: 'm1' }),
      t('a', 'x', 'pass', { model: 'm2' }),
      t('a', 'x', 'fail', { model: 'm2' }),
      t('b', 'x', 'pass', { model: 'm1' }),
      t('b', 'x', 'pass', { model: 'm1' }),
      t('b', 'x', 'pass', { model: 'm2' }),
      t('b', 'x', 'pass', { model: 'm2' }),
    ];
    const boards = computeBoards(trials, [
      { id: 'm1', label: 'M1' },
      { id: 'm2', label: 'M2' },
    ]);
    const index = buildBenchIndex(boards);
    const a = index.entries.find((e) => e.agent === 'a')!;
    const b = index.entries.find((e) => e.agent === 'b')!;
    expect(index.version).toBe('bench-index-v1');
    expect(a.index).toBeCloseTo(75, 5);
    expect(a.components).toHaveLength(2);
    expect(b.index).toBeCloseTo(100, 5);
    expect(b.rank).toBe(1);
    expect(a.rank).toBe(2);
  });

  it('只有一个模型榜时指数就是该榜分数', () => {
    const trials: BenchTrial[] = [
      t('a', 'x', 'pass', { model: 'm1' }),
      t('a', 'x', 'fail', { model: 'm1' }),
    ];
    const boards = computeBoards(trials, [{ id: 'm1', label: 'M1' }]);
    const index = buildBenchIndex(boards);
    expect(index.entries[0]!.index).toBeCloseTo(50, 5);
    expect(index.entries[0]!.components).toHaveLength(1);
  });
});
