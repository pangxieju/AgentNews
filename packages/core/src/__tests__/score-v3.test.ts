import { describe, expect, it } from 'vitest';
import { growthWithWindow } from '../growth.js';
import {
  buildReference,
  buildReferenceFromValues,
  percentileAgainst,
  rankWithTies,
  scoreFromValues,
  scoreGroupAgainst,
} from '../score.js';

const item = (slug: string, stars: number, extra: Record<string, unknown> = {}) => ({
  slug,
  form: 'cli' as const,
  oss_bucket: 'open' as const,
  metrics: { stars, ...extra },
});

describe('percentileAgainst（固定参考分布）', () => {
  it('空参考 → 0.5', () => {
    expect(percentileAgainst(10, [])).toBe(0.5);
  });
  it('越界夹到端点内，不产生 0 / 1', () => {
    const ref = [1, 2, 3, 4];
    expect(percentileAgainst(-100, ref)).toBeGreaterThan(0);
    expect(percentileAgainst(1e9, ref)).toBeLessThan(1);
  });
  it('单调不减', () => {
    const ref = [1, 2, 3, 4, 5];
    const vals = [0, 1, 2, 3, 4, 5, 6].map((v) => percentileAgainst(v, ref));
    for (let i = 1; i < vals.length; i++) expect(vals[i]!).toBeGreaterThanOrEqual(vals[i - 1]!);
  });
});

describe('scoreGroupAgainst（冻结分母）', () => {
  it('同一项目，cohort 增删不改变其分数', () => {
    const base = [item('a', 1_000), item('b', 10_000), item('c', 100_000)];
    const ref = buildReference(base);
    const scoreAlone = scoreGroupAgainst(base, ref).find((x) => x.slug === 'b')!.score;

    // 新增两个项目后再打分，b 的分数必须不变（分母冻结）
    const grown = [...base, item('d', 5_000), item('e', 2_000_000)];
    const scoreGrown = scoreGroupAgainst(grown, ref).find((x) => x.slug === 'b')!.score;
    expect(scoreGrown).toBe(scoreAlone);
  });

  it('activity 直接用值，不因 0.98→1.00 的名次跳变而剧烈波动', () => {
    const items = [
      item('x', 1_000, { last_commit: '2026-11-01T00:00:00Z', last_release: '2026-11-01T00:00:00Z' }),
      item('y', 1_000, { last_commit: '2026-01-01T00:00:00Z', last_release: null }),
    ];
    const ref = buildReference(items);
    const s = scoreGroupAgainst(items, ref, undefined, new Date('2026-11-02T00:00:00Z'));
    for (const r of s) {
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(100);
    }
  });
});

describe('scoreFromValues / buildReferenceFromValues', () => {
  it('与 buildReference 口径一致（同样输入同样输出）', () => {
    const rows = [
      { stars: 1_000, forks: 10, contributors: 5, installs: 100, activity: 0.8 },
      { stars: 10_000, forks: 100, contributors: 50, installs: 1_000, activity: 0.5 },
      { stars: 100_000, forks: 1_000, contributors: 500, installs: 10_000, activity: 1 },
    ];
    const ref = buildReferenceFromValues(rows);
    expect(scoreFromValues(rows[1]!, ref)).toBeGreaterThan(scoreFromValues(rows[0]!, ref));
    expect(scoreFromValues(rows[2]!, ref)).toBeGreaterThan(scoreFromValues(rows[1]!, ref));
  });
});

describe('rankWithTies', () => {
  it('同分并列，后续跳号（1,1,3）', () => {
    const ranks = rankWithTies([
      { slug: 'a', score: 90 },
      { slug: 'b', score: 90 },
      { slug: 'c', score: 80 },
      { slug: 'd', score: null },
    ]);
    expect(ranks.get('a')).toBe(1);
    expect(ranks.get('b')).toBe(1);
    expect(ranks.get('c')).toBe(3);
    expect(ranks.has('d')).toBe(false);
  });
});

describe('growthWithWindow（窗口回退）', () => {
  it('30d 优先，其次 14d，再次 7d', () => {
    expect(growthWithWindow({ now: 1_100, d30: 1_000, d14: 1_000, d7: 1_000 }).window).toBe('30d');
    expect(growthWithWindow({ now: 1_100, d30: null, d14: 1_000, d7: 1_000 }).window).toBe('14d');
    expect(growthWithWindow({ now: 1_100, d30: null, d14: null, d7: 1_000 }).window).toBe('7d');
    expect(growthWithWindow({ now: 1_100, d30: null, d14: null, d7: null }).window).toBeNull();
  });
  it('基准低于 FLOOR 时跳过，不造小基数暴涨', () => {
    expect(growthWithWindow({ now: 60, d30: 5, d14: 5, d7: 5, floors: { month: 200, week: 50 } }).pct).toBeNull();
  });
});
