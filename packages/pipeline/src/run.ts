import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { type Agent, AgentsFileSchema, activityScore, buildReference, dataLevel, EXCLUDED_SLUG_SET, effectiveInstalls, FLOOR, FORMS, growthPct, growthWithWindow, installsBasis, isDormant, type Metrics, rankWithTies, SCORE_VERSION, type ScoreRow, scoreGroupAgainst } from '@agentnews/core';
import { parse } from 'yaml';
import { writeBenchHistory } from './bench-history.js';
import { collectAgent, type GitHubMode, githubHasQuota } from './collectors/index.js';
import { writeModelSnapshot } from './collectors/openrouter-models.js';
import { writePromptCatalog } from './collectors/phistory.js';
import { diffEvents, readSnapshotMetrics, writeEvents } from './events.js';
import { collectInstallHistory, type InstallHistory, writeInstallHistory } from './history.js';
import { syncIcons } from './icons.js';
import { beijingDate, bucketOf, DATA_DIR, errMsg, fromReference, isMain, loadEnv, ROOT, readJsonOr, readSnapshotMetrics as readSnap, shiftDate, toReference, tryModule, writeJson, writeText } from './lib.js';
import { collectSecurity, pickSecurityTargets, writeSecurity } from './security.js';
import { loadState, mergeState, newcomerAgeDays, saveState } from './state.js';
import { syncRemoteHistory } from './sync-history.js';
import { writeUsageSnapshot } from './usage.js';

const YAML_PATH = join(ROOT, 'agents.yaml');
loadEnv();
const s = (v: unknown): string | null => (typeof v === 'string' ? v : null), n = (v: unknown): number | null => (typeof v === 'number' ? v : null);
export async function loadAgents(): Promise<Agent[]> {
  const result = AgentsFileSchema.safeParse(parse(await readFile(YAML_PATH, 'utf8')));
  if (!result.success) { const issues = result.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n'); throw new Error(`agents.yaml 校验失败:\n${issues}`); }
  return result.data;
}
const readScoreFile = async (path: string): Promise<ScoreRow[] | null> => (await readJsonOr<{ rows?: ScoreRow[] } | null>(path, null))?.rows ?? null;
type ReferenceFile = { version: string; generated_at: string; groups: Record<string, Record<string, number[]>> };
const REFERENCE_DIR = join(DATA_DIR, 'reference');
async function loadReference(scorables: Parameters<typeof scoreGroupAgainst>[0], dormancy: Map<string, boolean>): Promise<ReferenceFile> {
  const path = join(REFERENCE_DIR, `${SCORE_VERSION}.json`), existing = await readJsonOr<ReferenceFile | null>(path, null);
  if (existing?.version === SCORE_VERSION && existing.groups) return existing;
  const groups: Record<string, Record<string, number[]>> = {};
  for (const form of FORMS) for (const bucket of ['open', 'closed'] as const) { const items = scorables.filter((sc) => sc.form === form && bucketOf(sc) === bucket && !dormancy.get(sc.slug)); if (items.length) groups[`${form}:${bucket}`] = fromReference(buildReference(items)); }
  const file: ReferenceFile = { version: SCORE_VERSION, generated_at: beijingDate(), groups };
  await writeJson(path, file, { newline: false }); console.log(`[reference] 建立冻结参考分布 → ${path}`); return file;
}
async function buildScorables(agents: Agent[], metricsMap: Map<string, Metrics>): Promise<Parameters<typeof scoreGroupAgainst>[0]> {
  const today = beijingDate(), snapsDir = join(DATA_DIR, 'snapshots'), snap = (days: number) => readSnap(snapsDir, shiftDate(today, -days));
  const [prev, weekAgo, fourteenAgo, monthAgo] = await Promise.all([snap(1), snap(7), snap(14), snap(30)]);
  return agents.map((agent) => ({ slug: agent.slug, form: agent.form, oss_bucket: agent.oss_bucket, metrics: metricsMap.get(agent.slug) ?? {}, ref: { prev: prev?.[agent.slug] ?? {}, weekAgo: weekAgo?.[agent.slug] ?? {}, fourteenAgo: fourteenAgo?.[agent.slug] ?? {}, monthAgo: monthAgo?.[agent.slug] ?? {} } }));
}
export async function runDaily(opts: { token?: string } = {}): Promise<{ snapshotPath: string; scorePath: string; rows: ScoreRow[] }> {
  const agents = await loadAgents(), today = beijingDate();
  console.log(`[run] ${today} · ${agents.length} agents`);
  const sync = await tryModule('history-sync', () => syncRemoteHistory({ dataDir: DATA_DIR, token: opts.token }));
  if (sync?.fetched) console.log(`[history-sync] 补齐 ${sync.fetched} 份历史文件`);
  if (sync?.missingDates.length) console.warn(`[history-sync] 远端仍缺 ${sync.missingDates.length} 天：${sync.missingDates.join(', ')}`);
  if (process.env.SKIP_ICONS !== '1') {
    await tryModule('icons', async () => {
      const r = await syncIcons(agents, { dir: join(ROOT, 'packages', 'web', 'public', 'icons'), manifestPath: join(DATA_DIR, 'icons.json'), concurrency: 6, log: (msg) => console.log(`[icons]${msg}`) });
      console.log(`[icons] ${r.ok}/${agents.length} 已缓存${r.failed.length ? `，失败：${r.failed.join(', ')}` : ''}`);
    }, '同步失败（不影响采集）');
  }
  const statePath = join(DATA_DIR, 'agents-state.json'), state = mergeState(await loadState(statePath), agents.map((a) => a.slug), today);
  await saveState(statePath, state);
  console.log(`[state] started_at=${state.started_at} · ${Object.keys(state.agents).length} agents`);
  const prevScoreDate = shiftDate(today, -1), prevRows = await readScoreFile(join(DATA_DIR, 'scores', `${prevScoreDate}.json`)), prevMetrics = await readSnapshotMetrics(join(DATA_DIR, 'snapshots'), prevScoreDate);
  const ghRepoCount = agents.filter((a) => a.sources.some((src) => src.kind === 'github')).length;
  const hasQuota = await githubHasQuota(opts.token, ghRepoCount), ghMode: GitHubMode = hasQuota ? 'api' : 'ungh';
  console.log(`[run] GitHub 通道：${ghMode}${hasQuota ? `（额度充足，${ghRepoCount} repo × 3 请求）` : '（额度不足，降级 ungh）'}`);
  const metricsMap = new Map<string, Metrics>(), errors: string[] = [];
  for (const agent of agents) {
    try {
      const r = await collectAgent(agent, opts.token, ghMode);
      metricsMap.set(agent.slug, r.metrics);
      if (r.errors.length) { console.warn(`  ! ${agent.slug}: ${r.errors.join('; ')}`); errors.push(...r.errors.map((e) => `${agent.slug}: ${e}`)); }
      else console.log(`  ✓ ${agent.slug}  stars=${r.metrics.stars ?? '-'}`);
    } catch (e) { console.warn(`  ✗ ${agent.slug}: ${errMsg(e)}`); metricsMap.set(agent.slug, {}); errors.push(`${agent.slug}: ${errMsg(e)}`); }
  }
  const staleSlugs = new Set<string>();
  if (prevMetrics) {
    const carry = ['npm_weekly_dl', 'npm_monthly_dl', 'pypi_monthly_dl', 'vscode_installs', 'jetbrains_downloads', 'stars', 'forks', 'contributors'] as const;
    for (const [slug, cur] of metricsMap) {
      const prev = prevMetrics[slug]; if (!prev) continue;
      for (const k of carry) if (cur[k] == null && prev[k] != null) { (cur as Record<string, unknown>)[k] = prev[k]; staleSlugs.add(slug); }
    }
    if (staleSlugs.size) console.log(`[fallback] ${staleSlugs.size} 个 agent 沿用上一日指标（stale_data）`);
  }
  if (![...metricsMap.values()].some((m) => typeof m.stars === 'number')) {
    console.error('[run] 本轮无任何 GitHub 数据，不写快照（保留上次成功数据）。请稍后重试或配置 GITHUB_TOKEN');
    return { snapshotPath: '', scorePath: '', rows: [] };
  }
  const snapshotPath = join(DATA_DIR, 'snapshots', `${today}.jsonl`);
  const lines = agents.map((a) => JSON.stringify({ slug: a.slug, form: a.form, oss_bucket: a.oss_bucket, metrics: metricsMap.get(a.slug) ?? {} }));
  await writeText(snapshotPath, `${lines.join('\n')}\n`);
  console.log(`[snapshot] ${lines.length} rows → ${snapshotPath}`);
  const usage = await tryModule('usage', () => writeUsageSnapshot(join(DATA_DIR, 'usage'), today, agents));
  if (usage) console.log(`[usage] ${Object.keys(usage.snapshot.agents).length} agents · top ${usage.snapshot.windows.month.top.length} → ${usage.path}`);
  const models = await tryModule('models', () => writeModelSnapshot(join(DATA_DIR, 'models'), today));
  if (models) console.log(`[models] top ${models.snapshot.windows.month.top.length} → ${models.path}`);
  const prompts = await tryModule('prompts', () => writePromptCatalog(join(DATA_DIR, 'prompts'), today, agents));
  if (prompts) console.log(`[prompts] ${Object.keys(prompts.catalog.agents).length} agents → ${prompts.path}`);
  const bh = await tryModule('bench', () => writeBenchHistory(DATA_DIR, today), '指数历史跳过');
  if (bh) console.log(`[bench] index ${bh.index.entries.length} agents → ${bh.path}`);
  let installHistory: InstallHistory | null = null;
  await tryModule('history', async () => {
    installHistory = await collectInstallHistory(agents, today);
    await writeInstallHistory(join(DATA_DIR, 'history', `${today}.json`), installHistory);
    console.log(`[history] ${Object.keys(installHistory.agents).length}/${agents.length} agents → data/history/${today}.json`);
  }, '回填失败，继续（周榜会缺数据）');
  const scorables = await buildScorables(agents, metricsMap), agentName = new Map(agents.map((a) => [a.slug, a.name]));
  const rows: ScoreRow[] = [], now = new Date();
  const dormancy = new Map(scorables.map((sc) => [sc.slug, isDormant(s(sc.metrics.last_commit), s(sc.metrics.last_release), now)]));
  const reference = await loadReference(scorables, dormancy);
  for (const form of FORMS) {
    const group = scorables.filter((sc) => sc.form === form);
    if (group.length === 0) continue;
    const scoreMap = new Map<string, number>(), bucketActiveSize = new Map<string, number>();
    for (const bucket of ['open', 'closed'] as const) {
      const active = group.filter((sc) => bucketOf(sc) === bucket && !dormancy.get(sc.slug));
      bucketActiveSize.set(bucket, active.length);
      const refGroup = reference.groups[`${form}:${bucket}`], ref = refGroup ? toReference(refGroup) : buildReference(active);
      for (const sc of active.length >= 2 ? scoreGroupAgainst(active, ref, undefined, now) : []) scoreMap.set(sc.slug, sc.score);
    }
    const enriched = group.map((item) => {
      const m = item.metrics, stars = n(m.stars), installs = effectiveInstalls(m), level = dataLevel(stars, installs), dormant = dormancy.get(item.slug) ?? false;
      return { item, m, stars, installs, level, dormant, score: level === 'L3' || dormant ? null : (scoreMap.get(item.slug) ?? null) };
    });
    const rankMap = new Map<string, number>();
    for (const bucket of ['open', 'closed'] as const) {
      const rankable = enriched.filter((e): e is typeof e & { score: number } => bucketOf(e.item) === bucket && e.score != null && !EXCLUDED_SLUG_SET.has(e.item.slug));
      for (const [slug, rank] of rankWithTies(rankable.map((e) => ({ slug: e.item.slug, score: e.score })))) rankMap.set(slug, rank);
    }
    const ordered = [...enriched.filter((e) => e.score != null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0)), ...enriched.filter((e) => e.score == null).sort((a, b) => a.item.slug.localeCompare(b.item.slug))];
    for (const e of ordered) {
      const { item, m, stars, installs, level, score, dormant } = e, basis = installsBasis(m);
      const refNum = (k: 'prev' | 'weekAgo' | 'monthAgo' | 'fourteenAgo') => n(item.ref?.[k]?.stars);
      const weekAgo = refNum('weekAgo'), monthAgo = refNum('monthAgo'), prevStars = refNum('prev'), fourteenAgoStars = refNum('fourteenAgo');
      const gw = growthWithWindow({ now: stars, d30: monthAgo, d14: fourteenAgoStars, d7: weekAgo }), growthPctOut = gw.pct == null ? null : Math.round(gw.pct * 10000) / 10000;
      const installsPrev = item.ref?.prev ? effectiveInstalls(item.ref.prev) : null, installsWeekAgo = item.ref?.weekAgo ? effectiveInstalls(item.ref.weekAgo) : null, installsMonthAgo = item.ref?.monthAgo ? effectiveInstalls(item.ref.monthAgo) : null;
      const hist = (installHistory as InstallHistory | null)?.agents[item.slug];
      const installsPrevEff = installsPrev ?? hist?.installs_1d_ago ?? null, installsWeekAgoEff = installsWeekAgo ?? hist?.installs_7d_ago ?? null, installsMonthAgoEff = installsMonthAgo ?? hist?.installs_30d_ago ?? null;
      const backfilled = hist != null && (installsWeekAgo == null || installsMonthAgo == null) && (hist.installs_7d_ago != null || hist.installs_30d_ago != null);
      const flags: string[] = [];
      if (errors.some((err) => err.startsWith(`${item.slug}:`))) flags.push('partial_data');
      if (level === 'L3') flags.push('no_data'); if (dormant) flags.push('dormant');
      if (basis === 'store_total') flags.push('store_installs');
      if (basis === 'weekly_dl' && installs != null && installs >= 1_000_000) flags.push('installs_may_include_ci');
      if (backfilled) flags.push('backfilled_installs'); if (staleSlugs.has(item.slug)) flags.push('stale_data');
      if ((bucketActiveSize.get(bucketOf(item)) ?? 0) <= 2 && level !== 'L3') flags.push('small_group');
      const createdAt = s(m.repo_created), firstListed = state.agents[item.slug]?.first_listed ?? null, ageDays = newcomerAgeDays(createdAt, firstListed, state.started_at, today);
      if (ageDays != null && ageDays <= 180) flags.push('newcomer');
      const scoreBasis = [stars != null && 'stars', n(m.forks) != null && 'forks', n(m.contributors) != null && 'contributors', installs != null && 'installs', (s(m.last_commit) || s(m.last_release)) && 'activity'].filter((x): x is string => !!x);
      rows.push({
        slug: item.slug, name: agentName.get(item.slug) ?? item.slug, form: item.form, oss_bucket: item.oss_bucket, score: score == null ? null : Math.round(score), rank_in_form: rankMap.get(item.slug) ?? null,
        delta_1d: stars != null && prevStars != null ? stars - prevStars : null, delta_7d: stars != null && weekAgo != null ? stars - weekAgo : null,
        installs_delta_7d: installs != null && installsWeekAgoEff != null ? installs - installsWeekAgoEff : null,
        installs_delta_30d: installs != null && installsMonthAgoEff != null ? installs - installsMonthAgoEff : null,
        growth_7d_installs_pct: growthPctSafe(installs, installsWeekAgoEff, 1000), growth_30d_installs_pct: growthPctSafe(installs, installsMonthAgoEff, 1000),
        delta_30d: stars != null && monthAgo != null ? stars - monthAgo : null,
        growth_7d_pct: growthPctSafe(stars, weekAgo, FLOOR.week), growth_30d_pct: growthPctSafe(stars, monthAgo, FLOOR.month),
        growth_pct: growthPctOut, growth_window: gw.window, score_basis: scoreBasis,
        metrics: {
          stars, forks: n(m.forks), contributors: n(m.contributors), installs, activity: activityScore(s(m.last_commit), s(m.last_release), now),
          last_release: s(m.last_release), last_commit: s(m.last_commit), open_issues: n(m.open_issues), repo_created: s(m.repo_created),
          installs_1d_ago: installsPrevEff, installs_7d_ago: installsWeekAgoEff, installs_30d_ago: installsMonthAgoEff,
          version: s(m.version), version_at: s(m.version_at), version_source: s(m.version_source),
          release_tag: s(m.release_tag), release_notes: s(m.release_notes), release_url: s(m.release_url),
          openrouter_tokens_day: n(m.openrouter_tokens_day), openrouter_tokens_week: n(m.openrouter_tokens_week), openrouter_tokens_month: n(m.openrouter_tokens_month), openrouter_requests_day: n(m.openrouter_requests_day), openrouter_requests_week: n(m.openrouter_requests_week), openrouter_requests_month: n(m.openrouter_requests_month),
          openrouter_rank_day: n(m.openrouter_rank_day), openrouter_rank_week: n(m.openrouter_rank_week), openrouter_rank_month: n(m.openrouter_rank_month), openrouter_category: s(m.openrouter_category),
          prompt_version: s(m.prompt_version), prompt_version_at: s(m.prompt_version_at), prompt_versions: n(m.prompt_versions), prompt_snapshots: n(m.prompt_snapshots),
        },
        data_level: level, flags, age_days: ageDays, first_listed: firstListed, score_version: SCORE_VERSION,
      });
    }
  }
  const scorePath = join(DATA_DIR, 'scores', `${today}.json`);
  await writeJson(scorePath, { date: today, version: SCORE_VERSION, rows }, { newline: false });
  console.log(`[scores] ${rows.length} rows → ${scorePath}`);
  const events = diffEvents(today, rows, prevRows, prevMetrics);
  if (events.length || !prevRows) { const p = await writeEvents(join(DATA_DIR, 'events'), today, events); console.log(`[events] ${events.length} 条 → ${p}`); }
  await tryModule('security', async () => {
    const targets = pickSecurityTargets(agents), sec = await collectSecurity(targets), p = await writeSecurity(DATA_DIR, today, sec), vals = Object.values(sec);
    const total = vals.reduce((sum, x) => sum + x.advisories, 0), mal = vals.reduce((sum, x) => sum + x.malicious, 0);
    console.log(`[security] ${targets.length} 包 · ${total} 条历史公告（含 ${mal} 条恶意包）→ ${p}`);
  });
  const archived = await archiveIfNeeded(today, rows);
  if (archived.length) console.log(`[archive] ${archived.join(', ')}`);
  return { snapshotPath, scorePath, rows };
}
function isoWeek(d: Date): { year: number; week: number } {
  const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return { year: t.getUTCFullYear(), week: Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7) };
}
async function archiveIfNeeded(today: string, rows: ScoreRow[]): Promise<string[]> {
  const d = new Date(`${today}T00:00:00Z`), tomorrow = new Date(d), written: string[] = [], dir = join(DATA_DIR, 'archive');
  tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
  const write = async (period: string, name: string) => { await writeJson(join(dir, `${name}.json`), { period, label: name, end: today, version: SCORE_VERSION, rows }, { newline: false }); written.push(name); };
  if (d.getUTCDay() === 0) { const { year, week } = isoWeek(d); await write('week', `${year}-W${String(week).padStart(2, '0')}`); }
  if (tomorrow.getUTCMonth() !== d.getUTCMonth()) await write('month', today.slice(0, 7));
  return written;
}
function growthPctSafe(now: number | null, then: number | null | undefined, floor: number): number | null { const g = growthPct(now ?? null, then ?? null, floor); return g == null ? null : Math.round(g * 10000) / 10000; }
if (isMain(import.meta.url)) {
  const token = process.env.GITHUB_TOKEN?.trim();
  console.log(token ? `[env] GITHUB_TOKEN 已加载（${token.slice(0, 4)}…${token.slice(-4)}，len=${token.length}）` : '[env] 未发现 GITHUB_TOKEN —— 将走 ungh 降级通道（拿不到 contributors/release）');
  runDaily({ token }).then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
}
