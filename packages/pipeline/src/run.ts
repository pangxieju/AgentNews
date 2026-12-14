import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type Agent,
  AgentsFileSchema,
  activityScore,
  buildReference,
  dataLevel,
  EXCLUDED_SLUG_SET,
  effectiveInstalls,
  FLOOR,
  FORMS,
  growthPct,
  growthWithWindow,
  installsBasis,
  isDormant,
  type Metrics,
  rankWithTies,
  SCORE_VERSION,
  type ScoreReference,
  type ScoreRow,
  scoreGroupAgainst,
} from '@agentnews/core';
import { parse } from 'yaml';
import { writeBenchHistory } from './bench-history.js';
import { collectAgent, type GitHubMode, githubHasQuota } from './collectors/index.js';
import { writeModelSnapshot } from './collectors/openrouter-models.js';
import { writePromptCatalog } from './collectors/phistory.js';
import { diffEvents, readSnapshotMetrics, writeEvents } from './events.js';
import { collectInstallHistory, type InstallHistory, writeInstallHistory } from './history.js';
import { syncIcons } from './icons.js';
import { collectSecurity, pickSecurityTargets, writeSecurity } from './security.js';
import { loadState, mergeState, newcomerAgeDays, saveState } from './state.js';
import { syncRemoteHistory } from './sync-history.js';
import { writeUsageSnapshot } from './usage.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const YAML_PATH = join(ROOT, 'agents.yaml');
const isoStr = (v: unknown): string | null => (typeof v === 'string' ? v : null);
for (const file of ['.env.local', '.env']) {
  try {
    process.loadEnvFile(join(ROOT, file));
  } catch {
  }
}
const DATA_DIR = join(ROOT, 'data');
function isoDate(d = new Date()): string {
  const cn = new Date(d.getTime() + 8 * 3_600_000);
  return cn.toISOString().slice(0, 10);
}
export async function loadAgents(): Promise<Agent[]> {
  const raw = await readFile(YAML_PATH, 'utf8');
  const parsed = parse(raw);
  const result = AgentsFileSchema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`agents.yaml 校验失败:\n${issues}`);
  }
  return result.data;
}
const bucketOf = (s: { oss_bucket: string }) => (s.oss_bucket === 'closed' ? 'closed' : 'open');
async function readScoreFile(path: string): Promise<ScoreRow[] | null> {
  try {
    const raw = await readFile(path, 'utf8');
    const parsed = JSON.parse(raw) as { rows?: ScoreRow[] };
    return parsed.rows ?? null;
  } catch {
    return null;
  }
}
type ReferenceFile = {
  version: string;
  generated_at: string;
  groups: Record<string, Record<string, number[]>>;
};
const REFERENCE_DIR = join(DATA_DIR, 'reference');
const toReference = (group: Record<string, number[]>): ScoreReference => {
  const m: ScoreReference = new Map();
  for (const [k, v] of Object.entries(group)) m.set(k as never, v);
  return m;
};
const fromReference = (ref: ScoreReference): Record<string, number[]> => {
  const o: Record<string, number[]> = {};
  for (const [k, v] of ref) o[k] = v;
  return o;
};
async function loadReference(
  scorables: Parameters<typeof scoreGroupAgainst>[0],
  dormancy: Map<string, boolean>,
): Promise<ReferenceFile> {
  const path = join(REFERENCE_DIR, `${SCORE_VERSION}.json`);
  try {
    const raw = JSON.parse(await readFile(path, 'utf8')) as ReferenceFile;
    if (raw?.version === SCORE_VERSION && raw.groups) return raw;
  } catch {
  }
  const groups: Record<string, Record<string, number[]>> = {};
  for (const form of FORMS) {
    for (const bucket of ['open', 'closed'] as const) {
      const items = scorables.filter(
        (s) => s.form === form && bucketOf(s) === bucket && !dormancy.get(s.slug),
      );
      if (!items.length) continue;
      groups[`${form}:${bucket}`] = fromReference(buildReference(items));
    }
  }
  const file: ReferenceFile = { version: SCORE_VERSION, generated_at: isoDate(), groups };
  await mkdir(REFERENCE_DIR, { recursive: true });
  await writeFile(path, JSON.stringify(file, null, 2));
  console.log(`[reference] 建立冻结参考分布 → ${path}`);
  return file;
}
async function buildScorables(
  agents: Agent[],
  metricsMap: Map<string, Metrics>,
): Promise<Parameters<typeof scoreGroupAgainst>[0]> {
  const today = isoDate();
  const prev = await readSnapshotMetrics(join(DATA_DIR, 'snapshots'), prevDate(today));
  const weekAgo = await readSnapshotMetrics(join(DATA_DIR, 'snapshots'), daysAgo(today, 7));
  const fourteenAgo = await readSnapshotMetrics(join(DATA_DIR, 'snapshots'), daysAgo(today, 14));
  const monthAgo = await readSnapshotMetrics(join(DATA_DIR, 'snapshots'), daysAgo(today, 30));
  return agents.map((agent) => {
    const m = metricsMap.get(agent.slug) ?? {};
    return {
      slug: agent.slug,
      form: agent.form,
      oss_bucket: agent.oss_bucket,
      metrics: m,
      ref: {
        prev: prev?.[agent.slug] ?? {},
        weekAgo: weekAgo?.[agent.slug] ?? {},
        fourteenAgo: fourteenAgo?.[agent.slug] ?? {},
        monthAgo: monthAgo?.[agent.slug] ?? {},
      },
    };
  });
}
function prevDate(today: string): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return isoDate(d);
}
function daysAgo(today: string, n: number): string {
  const d = new Date(`${today}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - n);
  return isoDate(d);
}
export async function runDaily(opts: { token?: string } = {}): Promise<{
  snapshotPath: string;
  scorePath: string;
  rows: ScoreRow[];
}> {
  const agents = await loadAgents();
  const today = isoDate();
  console.log(`[run] ${today} · ${agents.length} agents`);
  try {
    const sync = await syncRemoteHistory({ dataDir: DATA_DIR, token: opts.token });
    if (sync.fetched) console.log(`[history-sync] 补齐 ${sync.fetched} 份历史文件`);
    if (sync.missingDates.length) {
      console.warn(`[history-sync] 远端仍缺 ${sync.missingDates.length} 天：${sync.missingDates.join(', ')}`);
    }
  } catch (e) {
    console.warn(`[history-sync] 跳过：${e instanceof Error ? e.message : e}`);
  }
  if (process.env.SKIP_ICONS !== '1') {
    try {
      const r = await syncIcons(agents, {
        dir: join(ROOT, 'packages', 'web', 'public', 'icons'),
        manifestPath: join(DATA_DIR, 'icons.json'),
        concurrency: 6,
        log: (s) => console.log(`[icons]${s}`),
      });
      console.log(`[icons] ${r.ok}/${agents.length} 已缓存${r.failed.length ? `，失败：${r.failed.join(', ')}` : ''}`);
    } catch (e) {
      console.warn(`[icons] 同步失败（不影响采集）：${e instanceof Error ? e.message : e}`);
    }
  }
  const statePath = join(DATA_DIR, 'agents-state.json');
  const statePrev = await loadState(statePath);
  const state = mergeState(statePrev, agents.map((a) => a.slug), today);
  await saveState(statePath, state);
  console.log(`[state] started_at=${state.started_at} · ${Object.keys(state.agents).length} agents`);
  const prevScoreDate = prevDate(today);
  const prevRows = await readScoreFile(join(DATA_DIR, 'scores', `${prevScoreDate}.json`));
  const prevMetrics = await readSnapshotMetrics(join(DATA_DIR, 'snapshots'), prevScoreDate);
  const ghRepoCount = agents.filter((a) => a.sources.some((s) => s.kind === 'github')).length;
  const hasQuota = await githubHasQuota(opts.token, ghRepoCount);
  const ghMode: GitHubMode = hasQuota ? 'api' : 'ungh';
  console.log(
    `[run] GitHub 通道：${ghMode}` +
      (hasQuota ? `（额度充足，${ghRepoCount} repo × 3 请求）` : `（额度不足，降级 ungh）`),
  );
  const metricsMap = new Map<string, Metrics>();
  const errors: string[] = [];
  for (const agent of agents) {
    try {
      const r = await collectAgent(agent, opts.token, ghMode);
      metricsMap.set(agent.slug, r.metrics);
      if (r.errors.length) {
        console.warn(`  ! ${agent.slug}: ${r.errors.join('; ')}`);
        errors.push(...r.errors.map((e) => `${agent.slug}: ${e}`));
      } else {
        console.log(`  ✓ ${agent.slug}  stars=${r.metrics.stars ?? '-'}`);
      }
    } catch (e) {
      console.warn(`  ✗ ${agent.slug}: ${e instanceof Error ? e.message : e}`);
      metricsMap.set(agent.slug, {});
      errors.push(`${agent.slug}: ${e instanceof Error ? e.message : e}`);
    }
  }
  const staleSlugs = new Set<string>();
  const prevSnapForFallback = await readSnapshotMetrics(join(DATA_DIR, 'snapshots'), prevDate(today));
  if (prevSnapForFallback) {
    const carry = [
      'npm_weekly_dl',
      'npm_monthly_dl',
      'pypi_monthly_dl',
      'vscode_installs',
      'jetbrains_downloads',
      'stars',
      'forks',
      'contributors',
    ] as const;
    for (const [slug, cur] of metricsMap) {
      const prev = prevSnapForFallback[slug];
      if (!prev) continue;
      for (const k of carry) {
        if (cur[k] == null && prev[k] != null) {
          (cur as Record<string, unknown>)[k] = prev[k];
          staleSlugs.add(slug);
        }
      }
    }
    if (staleSlugs.size) console.log(`[fallback] ${staleSlugs.size} 个 agent 沿用上一日指标（stale_data）`);
  }
  const anyStars = [...metricsMap.values()].some((m) => typeof m.stars === 'number');
  if (!anyStars) {
    console.error('[run] 本轮无任何 GitHub 数据，不写快照（保留上次成功数据）。请稍后重试或配置 GITHUB_TOKEN');
    return { snapshotPath: '', scorePath: '', rows: [] };
  }
  await mkdir(join(DATA_DIR, 'snapshots'), { recursive: true });
  const snapshotPath = join(DATA_DIR, 'snapshots', `${today}.jsonl`);
  const lines = agents.map((a) =>
    JSON.stringify({ slug: a.slug, form: a.form, oss_bucket: a.oss_bucket, metrics: metricsMap.get(a.slug) ?? {} }),
  );
  await writeFile(snapshotPath, `${lines.join('\n')}\n`);
  console.log(`[snapshot] ${lines.length} rows → ${snapshotPath}`);
  try {
    const usage = await writeUsageSnapshot(join(DATA_DIR, 'usage'), today, agents);
    console.log(`[usage] ${Object.keys(usage.snapshot.agents).length} agents · top ${usage.snapshot.windows.month.top.length} → ${usage.path}`);
  } catch (e) {
    console.warn(`[usage] 跳过：${e instanceof Error ? e.message : e}`);
  }
  try {
    const models = await writeModelSnapshot(join(DATA_DIR, 'models'), today);
    console.log(`[models] top ${models.snapshot.windows.month.top.length} → ${models.path}`);
  } catch (e) {
    console.warn(`[models] 跳过：${e instanceof Error ? e.message : e}`);
  }
  try {
    const prompts = await writePromptCatalog(join(DATA_DIR, 'prompts'), today, agents);
    console.log(`[prompts] ${Object.keys(prompts.catalog.agents).length} agents → ${prompts.path}`);
  } catch (e) {
    console.warn(`[prompts] 跳过：${e instanceof Error ? e.message : e}`);
  }
  try {
    const bh = await writeBenchHistory(DATA_DIR, today);
    if (bh) console.log(`[bench] index ${bh.index.entries.length} agents → ${bh.path}`);
  } catch (e) {
    console.warn(`[bench] 指数历史跳过：${e instanceof Error ? e.message : e}`);
  }
  let installHistory: InstallHistory | null = null;
  try {
    installHistory = await collectInstallHistory(agents, today);
    const historyPath = join(DATA_DIR, 'history', `${today}.json`);
    await writeInstallHistory(historyPath, installHistory);
    console.log(
      `[history] ${Object.keys(installHistory.agents).length}/${agents.length} agents → data/history/${today}.json`,
    );
  } catch (e) {
    console.warn(`[history] 回填失败，继续（周榜会缺数据）：${e instanceof Error ? e.message : e}`);
  }
  const scorables = await buildScorables(agents, metricsMap);
  const agentName = new Map(agents.map((a) => [a.slug, a.name]));
  const rows: ScoreRow[] = [];
  const now = new Date();
  const dormancy = new Map(
    scorables.map((s) => [
      s.slug,
      isDormant(isoStr(s.metrics.last_commit), isoStr(s.metrics.last_release), now),
    ]),
  );
  const bucketOf = (s: { oss_bucket: string }) => (s.oss_bucket === 'closed' ? 'closed' : 'open');
  const reference = await loadReference(scorables, dormancy);
  for (const form of FORMS) {
    const group = scorables.filter((s) => s.form === form);
    if (group.length === 0) continue;
    const scoreMap = new Map<string, number>();
    const bucketActiveSize = new Map<string, number>();
    for (const bucket of ['open', 'closed'] as const) {
      const activeBucketGroup = group.filter(
        (s) => bucketOf(s) === bucket && !dormancy.get(s.slug),
      );
      bucketActiveSize.set(bucket, activeBucketGroup.length);
      const refGroup = reference.groups[`${form}:${bucket}`];
      const ref = refGroup ? toReference(refGroup) : buildReference(activeBucketGroup);
      const scores =
        activeBucketGroup.length >= 2 ? scoreGroupAgainst(activeBucketGroup, ref, undefined, now) : [];
      for (const s of scores) scoreMap.set(s.slug, s.score);
    }
    const enriched = group.map((item) => {
      const m = item.metrics;
      const stars = typeof m.stars === 'number' ? m.stars : null;
      const installs = effectiveInstalls(m);
      const level = dataLevel(stars, installs);
      const dormant = dormancy.get(item.slug) ?? false;
      return {
        item,
        m,
        stars,
        installs,
        level,
        dormant,
        score: level === 'L3' || dormant ? null : (scoreMap.get(item.slug) ?? null),
      };
    });
    const rankMap = new Map<string, number>();
    for (const bucket of ['open', 'closed'] as const) {
      const bucketRankable = enriched.filter(
        (e): e is typeof e & { score: number } =>
          bucketOf(e.item) === bucket && e.score != null && !EXCLUDED_SLUG_SET.has(e.item.slug),
      );
      const ranks = rankWithTies(
        bucketRankable.map((e) => ({ slug: e.item.slug, score: e.score })),
      );
      for (const [slug, rank] of ranks) rankMap.set(slug, rank);
    }
    const ordered = [
      ...enriched
        .filter((e) => e.score != null)
        .sort((a, b) => (b.score ?? 0) - (a.score ?? 0)),
      ...enriched.filter((e) => e.score == null).sort((a, b) => a.item.slug.localeCompare(b.item.slug)),
    ];
    for (const e of ordered) {
      const { item, m, stars, installs, level, score, dormant } = e;
      const basis = installsBasis(m);
      const weekAgo = typeof item.ref?.weekAgo?.stars === 'number' ? item.ref.weekAgo.stars : null;
      const monthAgo = typeof item.ref?.monthAgo?.stars === 'number' ? item.ref.monthAgo.stars : null;
      const prevStars = typeof item.ref?.prev?.stars === 'number' ? item.ref.prev.stars : null;
      const fourteenAgoStars = typeof item.ref?.fourteenAgo?.stars === 'number' ? item.ref.fourteenAgo.stars : null;
      const gw = growthWithWindow({ now: stars, d30: monthAgo, d14: fourteenAgoStars, d7: weekAgo });
      const growthPctOut = gw.pct == null ? null : Math.round(gw.pct * 10000) / 10000;
      const installsPrev = item.ref?.prev ? effectiveInstalls(item.ref.prev) : null;
      const installsWeekAgo = item.ref?.weekAgo ? effectiveInstalls(item.ref.weekAgo) : null;
      const installsMonthAgo = item.ref?.monthAgo ? effectiveInstalls(item.ref.monthAgo) : null;
      const hist = installHistory?.agents[item.slug];
      const installsPrevEff = installsPrev ?? hist?.installs_1d_ago ?? null;
      const installsWeekAgoEff = installsWeekAgo ?? hist?.installs_7d_ago ?? null;
      const installsMonthAgoEff = installsMonthAgo ?? hist?.installs_30d_ago ?? null;
      const backfilled =
        hist != null && (installsWeekAgo == null || installsMonthAgo == null) && (hist.installs_7d_ago != null || hist.installs_30d_ago != null);
      const delta7dInstalls =
        installs != null && installsWeekAgoEff != null ? installs - installsWeekAgoEff : null;
      const delta30dInstalls =
        installs != null && installsMonthAgoEff != null ? installs - installsMonthAgoEff : null;
      const growth7dInstalls = growthPctSafe(installs, installsWeekAgoEff, 1000);
      const growth30dInstalls = growthPctSafe(installs, installsMonthAgoEff, 1000);
      const flags: string[] = [];
      if (errors.some((err) => err.startsWith(`${item.slug}:`))) flags.push('partial_data');
      if (level === 'L3') flags.push('no_data');
      if (dormant) flags.push('dormant');
      if (basis === 'store_total') flags.push('store_installs');
      if (basis === 'weekly_dl' && installs != null && installs >= 1_000_000) flags.push('installs_may_include_ci');
      if (backfilled) flags.push('backfilled_installs');
      if (staleSlugs.has(item.slug)) flags.push('stale_data');
      if ((bucketActiveSize.get(bucketOf(item)) ?? 0) <= 2 && level !== 'L3') flags.push('small_group');
      const createdAt = typeof m.repo_created === 'string' ? m.repo_created : null;
      const firstListed = state.agents[item.slug]?.first_listed ?? null;
      const ageDays = newcomerAgeDays(createdAt, firstListed, state.started_at, today);
      if (ageDays != null && ageDays <= 180) flags.push('newcomer');
      const scoreBasis: string[] = [];
      if (stars != null) scoreBasis.push('stars');
      if (typeof m.forks === 'number') scoreBasis.push('forks');
      if (typeof m.contributors === 'number') scoreBasis.push('contributors');
      if (installs != null) scoreBasis.push('installs');
      if (typeof m.last_commit === 'string' || typeof m.last_release === 'string') scoreBasis.push('activity');
      rows.push({
        slug: item.slug,
        name: agentName.get(item.slug) ?? item.slug,
        form: item.form,
        oss_bucket: item.oss_bucket,
        score: score == null ? null : Math.round(score),
        rank_in_form: rankMap.get(item.slug) ?? null,
        delta_1d: stars != null && prevStars != null ? stars - prevStars : null,
        delta_7d: stars != null && weekAgo != null ? stars - weekAgo : null,
        installs_delta_7d: delta7dInstalls,
        installs_delta_30d: delta30dInstalls,
        growth_7d_installs_pct: growth7dInstalls,
        growth_30d_installs_pct: growth30dInstalls,
        delta_30d: stars != null && monthAgo != null ? stars - monthAgo : null,
        growth_7d_pct: growthPctSafe(stars, weekAgo, FLOOR.week),
        growth_30d_pct: growthPctSafe(stars, monthAgo, FLOOR.month),
        growth_pct: growthPctOut,
        growth_window: gw.window,
        score_basis: scoreBasis,
        metrics: {
          stars,
          forks: typeof m.forks === 'number' ? m.forks : null,
          contributors: typeof m.contributors === 'number' ? m.contributors : null,
          installs,
          activity: activityScore(
            typeof m.last_commit === 'string' ? m.last_commit : null,
            typeof m.last_release === 'string' ? m.last_release : null,
            now,
          ),
          last_release: typeof m.last_release === 'string' ? m.last_release : null,
          last_commit: typeof m.last_commit === 'string' ? m.last_commit : null,
          open_issues: typeof m.open_issues === 'number' ? m.open_issues : null,
          repo_created: typeof m.repo_created === 'string' ? m.repo_created : null,
          installs_1d_ago: installsPrevEff,
          installs_7d_ago: installsWeekAgoEff,
          installs_30d_ago: installsMonthAgoEff,
          version: typeof m.version === 'string' ? m.version : null,
          version_at: typeof m.version_at === 'string' ? m.version_at : null,
          version_source: typeof m.version_source === 'string' ? m.version_source : null,
          release_tag: typeof m.release_tag === 'string' ? m.release_tag : null,
          release_notes: typeof m.release_notes === 'string' ? m.release_notes : null,
          release_url: typeof m.release_url === 'string' ? m.release_url : null,
          openrouter_tokens_day:
            typeof m.openrouter_tokens_day === 'number' ? m.openrouter_tokens_day : null,
          openrouter_tokens_week:
            typeof m.openrouter_tokens_week === 'number' ? m.openrouter_tokens_week : null,
          openrouter_tokens_month:
            typeof m.openrouter_tokens_month === 'number' ? m.openrouter_tokens_month : null,
          openrouter_requests_day:
            typeof m.openrouter_requests_day === 'number' ? m.openrouter_requests_day : null,
          openrouter_requests_week:
            typeof m.openrouter_requests_week === 'number' ? m.openrouter_requests_week : null,
          openrouter_requests_month:
            typeof m.openrouter_requests_month === 'number' ? m.openrouter_requests_month : null,
          openrouter_rank_day:
            typeof m.openrouter_rank_day === 'number' ? m.openrouter_rank_day : null,
          openrouter_rank_week:
            typeof m.openrouter_rank_week === 'number' ? m.openrouter_rank_week : null,
          openrouter_rank_month:
            typeof m.openrouter_rank_month === 'number' ? m.openrouter_rank_month : null,
          openrouter_category:
            typeof m.openrouter_category === 'string' ? m.openrouter_category : null,
          prompt_version: typeof m.prompt_version === 'string' ? m.prompt_version : null,
          prompt_version_at:
            typeof m.prompt_version_at === 'string' ? m.prompt_version_at : null,
          prompt_versions: typeof m.prompt_versions === 'number' ? m.prompt_versions : null,
          prompt_snapshots: typeof m.prompt_snapshots === 'number' ? m.prompt_snapshots : null,
        },
        data_level: level,
        flags,
        age_days: ageDays,
        first_listed: firstListed,
        score_version: SCORE_VERSION,
      });
    }
  }
  await mkdir(join(DATA_DIR, 'scores'), { recursive: true });
  const scorePath = join(DATA_DIR, 'scores', `${today}.json`);
  await writeFile(scorePath, JSON.stringify({ date: today, version: SCORE_VERSION, rows }, null, 2));
  console.log(`[scores] ${rows.length} rows → ${scorePath}`);
  const events = diffEvents(today, rows, prevRows, prevMetrics);
  if (events.length || !prevRows) {
    const p = await writeEvents(join(DATA_DIR, 'events'), today, events);
    console.log(`[events] ${events.length} 条 → ${p}`);
  }
  try {
    const targets = pickSecurityTargets(agents);
    const sec = await collectSecurity(targets);
    const p = await writeSecurity(DATA_DIR, today, sec);
    const total = Object.values(sec).reduce((s, x) => s + x.advisories, 0);
    const mal = Object.values(sec).reduce((s, x) => s + x.malicious, 0);
    console.log(`[security] ${targets.length} 包 · ${total} 条历史公告（含 ${mal} 条恶意包）→ ${p}`);
  } catch (e) {
    console.warn(`[security] 跳过：${e instanceof Error ? e.message : e}`);
  }
  const archived = await archiveIfNeeded(today, rows);
  if (archived.length) console.log(`[archive] ${archived.join(', ')}`);
  return { snapshotPath, scorePath, rows };
}
function isoWeek(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dayNum = t.getUTCDay() || 7; // 周日=7
  t.setUTCDate(t.getUTCDate() + 4 - dayNum); // 移到本周周四
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  return { year: t.getUTCFullYear(), week };
}
async function archiveIfNeeded(today: string, rows: ScoreRow[]): Promise<string[]> {
  const d = new Date(`${today}T00:00:00Z`);
  const dow = d.getUTCDay(); // 0=周日
  const tomorrow = new Date(d);
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const isMonthEnd = tomorrow.getUTCMonth() !== d.getUTCMonth();
  const isWeekEnd = dow === 0;
  const written: string[] = [];
  const dir = join(DATA_DIR, 'archive');
  await mkdir(dir, { recursive: true });
  if (isWeekEnd) {
    const { year, week } = isoWeek(d);
    const name = `${year}-W${String(week).padStart(2, '0')}`;
    await writeFile(
      join(dir, `${name}.json`),
      JSON.stringify({ period: 'week', label: name, end: today, version: SCORE_VERSION, rows }, null, 2),
    );
    written.push(name);
  }
  if (isMonthEnd) {
    const name = today.slice(0, 7); // YYYY-MM
    await writeFile(
      join(dir, `${name}.json`),
      JSON.stringify({ period: 'month', label: name, end: today, version: SCORE_VERSION, rows }, null, 2),
    );
    written.push(name);
  }
  return written;
}
function growthPctSafe(
  now: number | null,
  then: number | null | undefined,
  floor: number,
): number | null {
  const g = growthPct(now ?? null, then ?? null, floor);
  return g == null ? null : Math.round(g * 10000) / 10000;
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  const token = process.env.GITHUB_TOKEN?.trim();
  console.log(
    token
      ? `[env] GITHUB_TOKEN 已加载（${token.slice(0, 4)}…${token.slice(-4)}，len=${token.length}）`
      : '[env] 未发现 GITHUB_TOKEN —— 将走 ungh 降级通道（拿不到 contributors/release）',
  );
  runDaily({ token }).then(
    () => process.exit(0),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
}
