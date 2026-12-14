import type { ScoreRow } from '@agentnews/core';
import { elapsedDays, median, percentileRank } from '@agentnews/core';
export type HealthKey =
  | 'stars'
  | 'forks'
  | 'contributors'
  | 'installs'
  | 'activity'
  | 'commit'
  | 'release'
  | 'growth30';
type Def = {
  raw: (r: ScoreRow, now: Date) => number | null;
  higherBetter: boolean;
};
const DEFS: Record<HealthKey, Def> = {
  stars: { raw: (r) => r.metrics.stars ?? null, higherBetter: true },
  forks: { raw: (r) => r.metrics.forks ?? null, higherBetter: true },
  contributors: { raw: (r) => r.metrics.contributors ?? null, higherBetter: true },
  installs: { raw: (r) => r.metrics.installs ?? null, higherBetter: true },
  activity: {
    raw: (r) =>
      r.metrics.last_commit || r.metrics.last_release ? (r.metrics.activity ?? null) : null,
    higherBetter: true,
  },
  growth30: { raw: (r) => r.growth_30d_pct ?? null, higherBetter: true },
  commit: { raw: (r, now) => elapsedDays(r.metrics.last_commit, now), higherBetter: false },
  release: { raw: (r, now) => elapsedDays(r.metrics.last_release, now), higherBetter: false },
};
export type Position = {
  p: number;
  n: number;
};
export type GroupBoard = {
  n: number;
  position(key: HealthKey, slug: string): Position | null;
  medianOf(key: HealthKey): number | null;
};
export function buildGroupBoard(rows: ScoreRow[], form: string, now: Date): GroupBoard {
  const peers = rows.filter((r) => r.form === form);
  const cache = new Map<
    HealthKey,
    { positions: Map<string, number>; n: number; median: number | null }
  >();
  for (const key of Object.keys(DEFS) as HealthKey[]) {
    const def = DEFS[key];
    const items: { slug: string; raw: number; rank: number }[] = [];
    for (const r of peers) {
      const raw = def.raw(r, now);
      if (raw == null || !Number.isFinite(raw)) continue;
      items.push({ slug: r.slug, raw, rank: def.higherBetter ? raw : -raw });
    }
    const pcts = percentileRank(items.map((i) => i.rank));
    cache.set(key, {
      positions: new Map(items.map((i, idx) => [i.slug, pcts[idx] ?? 0.5])),
      n: items.length,
      median: median(items.map((i) => i.raw)),
    });
  }
  return {
    n: peers.length,
    position(key, slug) {
      const c = cache.get(key);
      const p = c?.positions.get(slug);
      return p == null || c == null ? null : { p, n: c.n };
    },
    medianOf(key) {
      return cache.get(key)?.median ?? null;
    },
  };
}
