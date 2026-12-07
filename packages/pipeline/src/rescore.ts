/**
 * 离线重算分数（Phase 0「止噪」）。
 *
 * 背景：旧打分用「当日 cohort」做分母，cohort 增删（批量收录 / 下榜）与采集抖动
 * 会让同一项目的分数一夜之间大幅漂移。本脚本把分母换成「冻结参考分布」并重写派生字段。
 *
 * 只重写派生字段，不动任何原始指标 / 增量 / 事件：
 *   score / rank_in_form / growth_pct / growth_window / score_basis / data_level / score_version
 *
 * 参考分布取自「最新一个 score 文件里有分（score != null）的 cohort」——那是最完整的 cohort。
 * 之后所有历史日都用它当分母，于是历史曲线不再被批次入库的时点污染。
 */
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  buildReferenceFromValues,
  dataLevel,
  EXCLUDED_SLUG_SET,
  rankWithTies,
  SCORE_VERSION,
  type ScoreMetricKey,
  type ScoreReference,
  type ScoreRow,
  scoreFromValues,
} from '@agentnews/core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA_DIR = join(ROOT, 'data');
const SCORES_DIR = join(DATA_DIR, 'scores');
const ARCHIVE_DIR = join(DATA_DIR, 'archive');

type ScoreFile = { date: string; version: string; rows: ScoreRow[] };

const num = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) ? v : null;
const bucketOf = (r: { oss_bucket: string }): 'open' | 'closed' =>
  r.oss_bucket === 'closed' ? 'closed' : 'open';

/** 从一行里取出参与打分的指标值（与旧 run.ts 的口径一致：热度类，不含能力） */
function valuesOf(row: ScoreRow): Partial<Record<ScoreMetricKey, number | null>> {
  const m = row.metrics ?? ({} as ScoreRow['metrics']);
  return {
    stars: num(m.stars),
    forks: num(m.forks),
    contributors: num(m.contributors),
    installs: num(m.installs),
    activity: num(m.activity),
    star_growth_30d: null,
  };
}

function basisOf(row: ScoreRow): string[] {
  const m = row.metrics ?? ({} as ScoreRow['metrics']);
  const out: string[] = [];
  if (num(m.stars) != null) out.push('stars');
  if (num(m.forks) != null) out.push('forks');
  if (num(m.contributors) != null) out.push('contributors');
  if (num(m.installs) != null) out.push('installs');
  if (num(m.activity) != null) out.push('activity');
  return out;
}

async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, 'utf8')) as T;
}

async function main(): Promise<void> {
  const files = (await readdir(SCORES_DIR)).filter((f) => f.endsWith('.json')).sort();
  if (!files.length) {
    console.log('[rescore] data/scores 为空，跳过');
    return;
  }
  const parsed: ScoreFile[] = [];
  for (const f of files) parsed.push(await readJson<ScoreFile>(join(SCORES_DIR, f)));

  // 1) 参考分布：优先复用已冻结的参考（分母稳定）；缺失时才用最新 cohort 建一次
  const latest = parsed[parsed.length - 1]!;
  const refPath = join(DATA_DIR, 'reference', `${SCORE_VERSION}.json`);
  const refGroups: Record<string, ScoreReference> = {};
  let hasStoredRef = false;
  try {
    const stored = await readJson<{
      version: string;
      groups: Record<string, Record<string, number[]>>;
    }>(refPath);
    if (stored?.version === SCORE_VERSION && stored.groups) {
      hasStoredRef = true;
      for (const [k, group] of Object.entries(stored.groups)) {
        const m: ScoreReference = new Map();
        for (const [metric, arr] of Object.entries(group)) m.set(metric as never, arr);
        refGroups[k] = m;
      }
      console.log(`[rescore] 复用已冻结参考分布 ${Object.keys(refGroups).length} 组（data/reference/${SCORE_VERSION}.json）`);
    }
  } catch {
    // 无参考文件 → 首次建立
  }
  if (!hasStoredRef) {
    const latestByKey = new Map<string, ScoreRow[]>();
    for (const r of latest.rows) {
      if (r.score == null) continue;
      const k = `${r.form}:${bucketOf(r)}`;
      if (!latestByKey.has(k)) latestByKey.set(k, []);
      latestByKey.get(k)!.push(r);
    }
    for (const [k, rows] of latestByKey) {
      refGroups[k] = buildReferenceFromValues(rows.map(valuesOf));
    }
    console.log(
      `[rescore] 建立参考分布 ${Object.keys(refGroups).length} 组（来自 ${latest.date} 的 ${[...latestByKey.values()].reduce((n, r) => n + r.length, 0)} 个有分条目）`,
    );
  }

  // 漂移统计（重算前后）
  const drift = { before: [] as number[], after: [] as number[] };
  const prevScoreOf = new Map<string, number>();

  const rescoredByDate = new Map<string, ScoreRow[]>();

  for (const file of parsed) {
    const rows = file.rows;
    const eligibleByKey = new Map<string, ScoreRow[]>();
    for (const r of rows) {
      if (r.score == null) continue; // 保持原有资格（L3 / dormant 不动）
      const k = `${r.form}:${bucketOf(r)}`;
      if (!eligibleByKey.has(k)) eligibleByKey.set(k, []);
      eligibleByKey.get(k)!.push(r);
    }

    for (const [k, group] of eligibleByKey) {
      const ref = refGroups[k] ?? buildReferenceFromValues(group.map(valuesOf));
      for (const r of group) r.score = scoreFromValues(valuesOf(r), ref);
    }

    // 名次：同 form × 同开闭源，并列同名次
    for (const group of eligibleByKey.values()) {
      const rankable = group.filter((r) => !EXCLUDED_SLUG_SET.has(r.slug));
      const ranks = rankWithTies(rankable.map((r) => ({ slug: r.slug, score: r.score })));
      for (const [slug, rank] of ranks) {
        const row = group.find((r) => r.slug === slug);
        if (row) row.rank_in_form = rank;
      }
    }

    // 统一增速 / 证据清单 / 完整度 / 版本
    for (const r of rows) {
      const g30 = r.growth_30d_pct ?? null;
      const g7 = r.growth_7d_pct ?? null;
      const growthPct = g30 != null ? g30 : g7;
      r.growth_pct = growthPct;
      r.growth_window = g30 != null ? '30d' : g7 != null ? '7d' : null;
      r.score_basis = basisOf(r);
      if (EXCLUDED_SLUG_SET.has(r.slug)) r.rank_in_form = null;
      const m = r.metrics ?? ({} as ScoreRow['metrics']);
      r.data_level = dataLevel(num(m.stars), num(m.installs));
      r.score_version = SCORE_VERSION;
    }

    // 漂移（相邻日，只看两日都有分的条目）
    for (const r of rows) {
      if (r.score == null) continue;
      const prev = prevScoreOf.get(r.slug);
      if (prev != null) drift.after.push(Math.abs(r.score - prev));
    }
    prevScoreOf.clear();
    for (const r of rows) if (r.score != null) prevScoreOf.set(r.slug, r.score);

    rescoredByDate.set(file.date, rows);
    await writeFile(
      join(SCORES_DIR, `${file.date}.json`),
      `${JSON.stringify({ date: file.date, version: SCORE_VERSION, rows }, null, 2)}\n`,
    );
    console.log(`[rescore] ${file.date}: ${eligibleByKey.size} 组 · ${rows.filter((r) => r.score != null).length} 个有分条目`);
  }

  // 2) 归档同步：把周/月档的 rows 换成其 end 日重算后的分数
  try {
    const afiles = (await readdir(ARCHIVE_DIR)).filter((f) => f.endsWith('.json')).sort();
    for (const f of afiles) {
      const a = await readJson<{ period: string; label: string; end: string; version: string; rows: ScoreRow[] }>(
        join(ARCHIVE_DIR, f),
      );
      const rows = rescoredByDate.get(a.end);
      if (!rows) continue;
      await writeFile(
        join(ARCHIVE_DIR, f),
        `${JSON.stringify({ period: a.period, label: a.label, end: a.end, version: SCORE_VERSION, rows }, null, 2)}\n`,
      );
      console.log(`[rescore] 归档 ${f} → ${a.end} 的分数`);
    }
  } catch (e) {
    console.warn(`[rescore] 归档同步跳过：${e instanceof Error ? e.message : e}`);
  }

  // 2.5) 首次建立时才落盘；已冻结的参考不覆盖（避免分母漂移）
  if (!hasStoredRef) {
    const refOut: Record<string, Record<string, number[]>> = {};
    for (const [k, ref] of Object.entries(refGroups)) {
      const o: Record<string, number[]> = {};
      for (const [metric, arr] of ref) o[metric] = arr;
      refOut[k] = o;
    }
    await mkdir(join(DATA_DIR, 'reference'), { recursive: true });
    await writeFile(
      join(DATA_DIR, 'reference', `${SCORE_VERSION}.json`),
      `${JSON.stringify({ version: SCORE_VERSION, generated_at: latest.date, groups: refOut }, null, 2)}
`,
    );
    console.log(`[rescore] 冻结参考分布 → data/reference/${SCORE_VERSION}.json`);
  }

  // 3) 报告
  const stat = (arr: number[]): string => {
    if (!arr.length) return 'n/a';
    const s = [...arr].sort((a, b) => a - b);
    const med = s[Math.floor(s.length / 2)]!;
    const p90 = s[Math.floor(s.length * 0.9)]!;
    return `median ${med.toFixed(2)} / p90 ${p90.toFixed(2)} / max ${s[s.length - 1]!.toFixed(1)}`;
  };
  console.log('\n[rescore] 分数日漂移（|Δ|，越小越稳）');
  console.log(`  重算后: ${stat(drift.after)}`);
  console.log(`  （对照：旧口径 median 1.00 / p90 10.90 / max 33.10）`);
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
