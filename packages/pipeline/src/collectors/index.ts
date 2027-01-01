import type { Agent, Metrics, Source } from '@agentnews/core';
import { errMsg, githubHeaders, sleep } from '../lib.js';
import { collectOpenRouter } from './openrouter.js';
import { collectPhistory } from './phistory.js';

export type CollectorResult = { agent: Agent; metrics: Metrics; errors: string[] };
export type GitHubMode = 'api' | 'ungh';
const UA = 'agentnews-m0', REPO_UA = `${UA} (github.com/pangxieju/AgentNews)`, repoHeaders = { 'User-Agent': REPO_UA };
const ghHeaders = (token?: string, accept = 'application/vnd.github+json') => githubHeaders(UA, token, accept);
type GitHubStats = { stars: number; forks: number; open_issues: number | null; last_commit: string; last_release: string | null; repo_created: string | null };
async function collectGitHubViaUngh(repo: string): Promise<GitHubStats> {
  const res = await fetch(`https://ungh.cc/repos/${repo}`, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`ungh ${repo}: ${res.status}`);
  const r = ((await res.json()) as { repo?: { stars: number; forks: number; pushedAt: string; createdAt?: string } }).repo;
  if (!r) throw new Error(`ungh ${repo}: empty`);
  return { stars: r.stars, forks: r.forks, open_issues: null, last_commit: r.pushedAt, last_release: null, repo_created: r.createdAt ?? null };
}
async function collectGitHub(repo: string, token?: string, mode: GitHubMode = 'api'): Promise<GitHubStats> {
  if (mode === 'ungh') return collectGitHubViaUngh(repo);
  let res: Response;
  try { res = await fetch(`https://api.github.com/repos/${repo}`, { headers: ghHeaders(token) }); } catch { return collectGitHubViaUngh(repo); }
  if (res.status === 403) { console.warn(`  ↳ ${repo}: API 限流，降级 ungh`); return collectGitHubViaUngh(repo); }
  if (res.status === 404) throw new Error(`github repo ${repo}: not-found(404)`);
  if (!res.ok) throw new Error(`github repo ${repo}: ${res.status}`);
  const d = (await res.json()) as { stargazers_count: number; forks_count: number; open_issues_count: number; pushed_at: string; created_at: string };
  return { stars: d.stargazers_count, forks: d.forks_count, open_issues: d.open_issues_count, last_commit: d.pushed_at, last_release: null, repo_created: d.created_at ?? null };
}
async function collectContributors(repo: string, token?: string): Promise<number | null> {
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/contributors?per_page=1&anon=true`, { headers: ghHeaders(token) });
    if (!res.ok) return null;
    const link = res.headers.get('link');
    if (!link) { const arr = (await res.json()) as unknown[]; return Array.isArray(arr) ? arr.length : null; }
    const m = link.match(/[?&]page=(\d+)>;\s*rel="last"/); return m ? Number(m[1]) : null;
  } catch { return null; }
}
async function githubRemaining(token?: string): Promise<number> {
  try { const res = await fetch('https://api.github.com/rate_limit', { headers: ghHeaders(token) }); return res.ok ? ((await res.json()) as { resources: { core: { remaining: number } } }).resources.core.remaining : 0; } catch { return 0; }
}
export async function githubHasQuota(token?: string, needRepos = 0): Promise<boolean> {
  const remaining = await githubRemaining(token);
  return needRepos <= 0 ? remaining >= 3 : remaining >= needRepos * 3;
}
async function collectNpm(pkg: string): Promise<{ npm_weekly_dl: number; npm_monthly_dl: number }> {
  const [wRes, mRes] = await Promise.all([fetch(`https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(pkg)}`), fetch(`https://api.npmjs.org/downloads/point/last-month/${encodeURIComponent(pkg)}`)]);
  if (!wRes.ok || !mRes.ok) throw new Error(`npm ${pkg}: ${wRes.status}/${mRes.status}`);
  const w = (await wRes.json()) as { downloads: number }, m = (await mRes.json()) as { downloads: number };
  return { npm_weekly_dl: w.downloads, npm_monthly_dl: m.downloads };
}
async function collectPypi(pkg: string, retries = 3): Promise<{ pypi_monthly_dl: number }> {
  let lastErr = '';
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(`https://pypistats.org/api/packages/${encodeURIComponent(pkg)}/recent`, { headers: repoHeaders });
      if (res.status === 429 || res.status >= 500) { lastErr = `pypi ${pkg}: ${res.status}`; await sleep(1500 * (attempt + 1)); continue; }
      if (!res.ok) throw new Error(`pypi ${pkg}: ${res.status}`);
      return { pypi_monthly_dl: ((await res.json()) as { data: { last_month: number } }).data.last_month };
    } catch (e) { lastErr = errMsg(e); await sleep(1000 * (attempt + 1)); }
  }
  throw new Error(lastErr || `pypi ${pkg}: failed`);
}
async function collectVscode(id: string): Promise<{ vscode_installs: number; version: string | null; version_at: string | null }> {
  const res = await fetch('https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json;api-version=3.0-preview.1' },
    body: JSON.stringify({ filters: [{ criteria: [{ filterType: 7, value: id }] }], flags: 914 }),
  });
  if (!res.ok) throw new Error(`vscode ${id}: ${res.status}`);
  const data = (await res.json()) as { results?: { extensions?: { statistics?: { statisticName: string; value: number }[]; versions?: { version?: string; lastUpdated?: string }[] }[] }[] };
  const ext = data.results?.[0]?.extensions?.[0], installs = ext?.statistics?.find((st) => st.statisticName === 'install')?.value;
  if (typeof installs !== 'number') throw new Error(`vscode ${id}: install statistic missing`);
  const v = ext?.versions?.[0];
  return { vscode_installs: installs, version: v?.version ?? null, version_at: v?.lastUpdated ?? null };
}
async function collectJetbrains(id: string): Promise<{ jetbrains_downloads: number }> {
  const res = await fetch(`https://plugins.jetbrains.com/api/plugins/${encodeURIComponent(id)}`, { headers: repoHeaders });
  if (!res.ok) throw new Error(`jetbrains ${id}: ${res.status}`);
  const data = (await res.json()) as { downloads?: number };
  return { jetbrains_downloads: typeof data.downloads === 'number' ? data.downloads : 0 };
}
type VersionInfo = { version: string | null; version_at: string | null };
const EMPTY_VERSION: VersionInfo = { version: null, version_at: null };
async function versionFrom<T>(url: string, headers: Record<string, string>, pick: (d: T) => VersionInfo): Promise<VersionInfo> {
  try { const res = await fetch(url, { headers }); return res.ok ? pick((await res.json()) as T) : { ...EMPTY_VERSION }; } catch { return { ...EMPTY_VERSION }; }
}
const npmVersion = (pkg: string) => versionFrom<{ 'dist-tags'?: { latest?: string }; time?: Record<string, string> }>(`https://registry.npmjs.org/${encodeURIComponent(pkg)}`, repoHeaders, (d) => { const v = d['dist-tags']?.latest ?? null; return { version: v, version_at: v ? (d.time?.[v] ?? null) : null }; });
const pypiVersion = (pkg: string) => versionFrom<{ info?: { version?: string }; urls?: Array<{ upload_time?: string }> }>(`https://pypi.org/pypi/${encodeURIComponent(pkg)}/json`, repoHeaders, (d) => ({ version: d.info?.version ?? null, version_at: d.urls?.find((u) => u.upload_time)?.upload_time ?? null }));
type GitHubVersion = { version: string | null; version_at: string | null; release_at: string | null; name: string | null; notes: string | null; url: string | null };
const emptyGithubVersion = (): GitHubVersion => ({ version: null, version_at: null, release_at: null, name: null, notes: null, url: null });
async function collectGithubVersion(repo: string, token?: string): Promise<GitHubVersion> {
  const headers = ghHeaders(token);
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
    if (res.status === 404) {
      const tagRes = await fetch(`https://api.github.com/repos/${repo}/tags?per_page=1`, { headers });
      if (!tagRes.ok) return emptyGithubVersion();
      const tag = ((await tagRes.json()) as Array<{ name?: string; commit?: { url?: string } }>)[0];
      if (!tag?.name) return emptyGithubVersion();
      let at: string | null = null;
      if (tag.commit?.url) { const cRes = await fetch(tag.commit.url, { headers }); if (cRes.ok) at = ((await cRes.json()) as { commit?: { committer?: { date?: string } } }).commit?.committer?.date ?? null; }
      return { ...emptyGithubVersion(), version: tag.name, version_at: at, url: `https://github.com/${repo}/releases/tag/${tag.name}` };
    }
    if (!res.ok) return emptyGithubVersion();
    const d = (await res.json()) as { tag_name?: string; published_at?: string; name?: string; body?: string; html_url?: string };
    return { version: d.tag_name ?? null, version_at: d.published_at ?? null, release_at: d.published_at ?? null, name: d.name?.trim() || null, notes: d.body ? d.body.slice(0, 1600) : null, url: d.html_url ?? null };
  } catch { return emptyGithubVersion(); }
}
const pickSource = (sources: Source[], kind: string): Source | undefined => { const list = sources.filter((sc) => sc.kind === kind); return list.find((sc) => sc.is_primary) ?? list[0]; };
export async function collectAgent(agent: Agent, token?: string, ghMode: GitHubMode = 'api'): Promise<CollectorResult> {
  const metrics: Metrics = {}, errors: string[] = [];
  const run = async (fn: () => Promise<void>) => { try { await fn(); } catch (e) { errors.push(errMsg(e)); } };
  const setVersion = (v: VersionInfo, source: string) => { if (v.version != null) { metrics.version = v.version; metrics.version_at = v.version_at; metrics.version_source = source; } };
  const ghSrc = pickSource(agent.sources, 'github');
  if (ghSrc) await run(async () => {
    Object.assign(metrics, await collectGitHub(ghSrc.identifier, token, ghMode));
    if (ghMode !== 'api') return;
    const [contrib, ver] = await Promise.all([collectContributors(ghSrc.identifier, token), collectGithubVersion(ghSrc.identifier, token)]);
    if (contrib != null) metrics.contributors = contrib;
    if (ver.release_at != null) metrics.last_release = ver.release_at;
    if (ver.version != null) { metrics.version = ver.version; metrics.version_at = ver.version_at; metrics.version_source = 'github'; }
    if (ver.url != null) { metrics.release_tag = ver.version; metrics.release_name = ver.name; metrics.release_notes = ver.notes; metrics.release_url = ver.url; }
  });
  for (const [kind, collectStats, fetchVersion] of [['npm', collectNpm, npmVersion], ['pypi', collectPypi, pypiVersion]] as const) {
    const src = pickSource(agent.sources, kind);
    if (src) await run(async () => { const [stats, v] = await Promise.all([collectStats(src.identifier), fetchVersion(src.identifier)]); Object.assign(metrics, stats); setVersion(v, kind); });
  }
  const vscodeSrc = pickSource(agent.sources, 'vscode');
  if (vscodeSrc) await run(async () => { const v = await collectVscode(vscodeSrc.identifier); metrics.vscode_installs = v.vscode_installs; setVersion(v, 'vscode'); });
  const jbSrc = pickSource(agent.sources, 'jetbrains');
  if (jbSrc) await run(async () => { Object.assign(metrics, await collectJetbrains(jbSrc.identifier)); });
  for (const [kind, collect] of [['openrouter', collectOpenRouter], ['phistory', collectPhistory]] as const) {
    const src = agent.sources.find((sc) => sc.kind === kind);
    if (src) await run(async () => { const r = await collect(src.identifier); if (r) Object.assign(metrics, r); });
  }
  return { agent, metrics, errors };
}
