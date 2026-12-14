import type { Agent, Metrics, Source } from '@agentnews/core';
import { collectOpenRouter } from './openrouter.js';
import { collectPhistory } from './phistory.js';
export type CollectorResult = {
  agent: Agent;
  metrics: Metrics;
  errors: string[];
};
export type GitHubMode = 'api' | 'ungh';
async function collectGitHubViaUngh(repo: string): Promise<{
  stars: number; forks: number; open_issues: number | null;
  last_commit: string; last_release: string | null; repo_created: string | null;
}> {
  const res = await fetch(`https://ungh.cc/repos/${repo}`, { headers: { 'User-Agent': 'agentnews-m0' } });
  if (!res.ok) throw new Error(`ungh ${repo}: ${res.status}`);
  const data = (await res.json()) as {
    repo?: { stars: number; forks: number; pushedAt: string; createdAt?: string; repo?: string };
  };
  const r = data.repo;
  if (!r) throw new Error(`ungh ${repo}: empty`);
  return {
    stars: r.stars,
    forks: r.forks,
    open_issues: null,
    last_commit: r.pushedAt,
    last_release: null,
    repo_created: r.createdAt ?? null,
  };
}
async function collectGitHub(repo: string, token?: string, mode: GitHubMode = 'api'): Promise<{
  stars: number; forks: number; open_issues: number | null;
  last_commit: string; last_release: string | null; repo_created: string | null;
}> {
  if (mode === 'ungh') return collectGitHubViaUngh(repo);
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agentnews-m0',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  let repoRes: Response;
  try {
    repoRes = await fetch(`https://api.github.com/repos/${repo}`, { headers });
  } catch {
    return collectGitHubViaUngh(repo);
  }
  if (repoRes.status === 403) {
    console.warn(`  ↳ ${repo}: API 限流，降级 ungh`);
    return collectGitHubViaUngh(repo);
  }
  if (repoRes.status === 404) throw new Error(`github repo ${repo}: not-found(404)`);
  if (!repoRes.ok) throw new Error(`github repo ${repo}: ${repoRes.status}`);
  const repoData = (await repoRes.json()) as {
    stargazers_count: number;
    forks_count: number;
    open_issues_count: number;
    pushed_at: string;
    created_at: string;
    license?: { spdx_id: string } | null;
  };
  return {
    stars: repoData.stargazers_count,
    forks: repoData.forks_count,
    open_issues: repoData.open_issues_count,
    last_commit: repoData.pushed_at,
    last_release: null,
    repo_created: repoData.created_at ?? null,
  };
}
async function collectContributors(repo: string, token?: string): Promise<number | null> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agentnews-m0',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/contributors?per_page=1&anon=true`, { headers });
    if (!res.ok) return null;
    const link = res.headers.get('link');
    if (!link) {
      const arr = (await res.json()) as unknown[];
      return Array.isArray(arr) ? arr.length : null;
    }
    const m = link.match(/[?&]page=(\d+)>;\s*rel="last"/);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}
async function githubRemaining(token?: string): Promise<number> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'User-Agent': 'agentnews-m0' };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch('https://api.github.com/rate_limit', { headers });
    if (!res.ok) return 0;
    const data = (await res.json()) as { resources: { core: { remaining: number } } };
    return data.resources.core.remaining;
  } catch {
    return 0;
  }
}
export async function githubHasQuota(token?: string, needRepos = 0): Promise<boolean> {
  const remaining = await githubRemaining(token);
  if (needRepos <= 0) return remaining >= 3;
  return remaining >= needRepos * 3;
}
async function collectNpm(pkg: string): Promise<{
  npm_weekly_dl: number;
  npm_monthly_dl: number;
}> {
  const [weekly, monthly] = await Promise.all([
    fetch(`https://api.npmjs.org/downloads/point/last-week/${encodeURIComponent(pkg)}`),
    fetch(`https://api.npmjs.org/downloads/point/last-month/${encodeURIComponent(pkg)}`),
  ]);
  if (!weekly.ok || !monthly.ok) {
    throw new Error(`npm ${pkg}: ${weekly.status}/${monthly.status}`);
  }
  const w = (await weekly.json()) as { downloads: number };
  const m = (await monthly.json()) as { downloads: number };
  return { npm_weekly_dl: w.downloads, npm_monthly_dl: m.downloads };
}
async function collectPypi(pkg: string, retries = 3): Promise<{ pypi_monthly_dl: number }> {
  let lastErr = '';
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const res = await fetch(
        `https://pypistats.org/api/packages/${encodeURIComponent(pkg)}/recent`,
        { headers: { 'User-Agent': 'agentnews-m0 (github.com/pangxieju/AgentNews)' } },
      );
      if (res.status === 429 || res.status >= 500) {
        lastErr = `pypi ${pkg}: ${res.status}`;
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      if (!res.ok) throw new Error(`pypi ${pkg}: ${res.status}`);
      const data = (await res.json()) as { data: { last_month: number } };
      return { pypi_monthly_dl: data.data.last_month };
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  throw new Error(lastErr || `pypi ${pkg}: failed`);
}
async function collectVscode(extensionId: string): Promise<{
  vscode_installs: number;
  version: string | null;
  version_at: string | null;
}> {
  const res = await fetch('https://marketplace.visualstudio.com/_apis/public/gallery/extensionquery', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json;api-version=3.0-preview.1' },
    body: JSON.stringify({
      filters: [{ criteria: [{ filterType: 7, value: extensionId }] }],
      flags: 914,
    }),
  });
  if (!res.ok) throw new Error(`vscode ${extensionId}: ${res.status}`);
  const data = (await res.json()) as {
    results?: {
      extensions?: {
        statistics?: { statisticName: string; value: number }[];
        versions?: { version?: string; lastUpdated?: string }[];
      }[];
    }[];
  };
  const ext = data.results?.[0]?.extensions?.[0];
  const installs = ext?.statistics?.find((s) => s.statisticName === 'install')?.value;
  if (typeof installs !== 'number') throw new Error(`vscode ${extensionId}: install statistic missing`);
  const v = ext?.versions?.[0];
  return {
    vscode_installs: installs,
    version: v?.version ?? null,
    version_at: v?.lastUpdated ?? null,
  };
}
async function collectJetbrains(pluginId: string): Promise<{ jetbrains_downloads: number }> {
  const res = await fetch(`https://plugins.jetbrains.com/api/plugins/${encodeURIComponent(pluginId)}`, {
    headers: { 'User-Agent': 'agentnews-m0 (github.com/pangxieju/AgentNews)' },
  });
  if (!res.ok) throw new Error(`jetbrains ${pluginId}: ${res.status}`);
  const data = (await res.json()) as { downloads?: number };
  const downloads = typeof data.downloads === 'number' ? data.downloads : 0;
  return { jetbrains_downloads: downloads };
}
async function collectNpmVersion(pkg: string): Promise<{
  version: string | null;
  version_at: string | null;
}> {
  try {
    const res = await fetch(`https://registry.npmjs.org/${encodeURIComponent(pkg)}`, {
      headers: { 'User-Agent': 'agentnews-m0 (github.com/pangxieju/AgentNews)' },
    });
    if (!res.ok) return { version: null, version_at: null };
    const d = (await res.json()) as {
      'dist-tags'?: { latest?: string };
      time?: Record<string, string>;
    };
    const v = d['dist-tags']?.latest ?? null;
    const at = v ? d.time?.[v] ?? null : null;
    return { version: v, version_at: at ?? null };
  } catch {
    return { version: null, version_at: null };
  }
}
async function collectPypiVersion(pkg: string): Promise<{
  version: string | null;
  version_at: string | null;
}> {
  try {
    const res = await fetch(`https://pypi.org/pypi/${encodeURIComponent(pkg)}/json`, {
      headers: { 'User-Agent': 'agentnews-m0 (github.com/pangxieju/AgentNews)' },
    });
    if (!res.ok) return { version: null, version_at: null };
    const d = (await res.json()) as {
      info?: { version?: string };
      urls?: Array<{ upload_time?: string }>;
    };
    const v = d.info?.version ?? null;
    const at = d.urls?.find((u) => u.upload_time)?.upload_time ?? null;
    return { version: v, version_at: at ?? null };
  } catch {
    return { version: null, version_at: null };
  }
}
async function collectGithubVersion(repo: string, token?: string): Promise<{
  version: string | null;
  version_at: string | null;
  release_at: string | null;
  name: string | null;
  notes: string | null;
  url: string | null;
}> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agentnews-m0',
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, { headers });
    if (res.status === 404) {
      const tagRes = await fetch(`https://api.github.com/repos/${repo}/tags?per_page=1`, { headers });
      if (!tagRes.ok) return { version: null, version_at: null, release_at: null, name: null, notes: null, url: null };
      const tags = (await tagRes.json()) as Array<{ name?: string; commit?: { sha?: string; url?: string } }>;
      const tag = tags[0];
      if (!tag?.name) return { version: null, version_at: null, release_at: null, name: null, notes: null, url: null };
      let at: string | null = null;
      if (tag.commit?.url) {
        const cRes = await fetch(tag.commit.url, { headers });
        if (cRes.ok) {
          const c = (await cRes.json()) as { commit?: { committer?: { date?: string } } };
          at = c.commit?.committer?.date ?? null;
        }
      }
      return {
        version: tag.name,
        version_at: at,
        release_at: null,
        name: null,
        notes: null,
        url: `https://github.com/${repo}/releases/tag/${tag.name}`,
      };
    }
    if (!res.ok) return { version: null, version_at: null, release_at: null, name: null, notes: null, url: null };
    const d = (await res.json()) as {
      tag_name?: string;
      published_at?: string;
      name?: string;
      body?: string;
      html_url?: string;
    };
    return {
      version: d.tag_name ?? null,
      version_at: d.published_at ?? null,
      release_at: d.published_at ?? null,
      name: d.name?.trim() || null,
      notes: d.body ? d.body.slice(0, 1600) : null,
      url: d.html_url ?? null,
    };
  } catch {
    return { version: null, version_at: null, release_at: null, name: null, notes: null, url: null };
  }
}
export async function collectAgent(
  agent: Agent,
  token?: string,
  ghMode: GitHubMode = 'api',
): Promise<CollectorResult> {
  const metrics: Metrics = {};
  const errors: string[] = [];
  const ghSources = agent.sources.filter((s) => s.kind === 'github');
  const ghPrimary = ghSources.find((s) => s.is_primary) ?? ghSources[0];
  if (ghPrimary) {
    try {
      const g = await collectGitHub(ghPrimary.identifier, token, ghMode);
      Object.assign(metrics, g);
      if (ghMode === 'api') {
        const [contrib, ver] = await Promise.all([
          collectContributors(ghPrimary.identifier, token),
          collectGithubVersion(ghPrimary.identifier, token),
        ]);
        if (contrib != null) metrics.contributors = contrib;
        if (ver.release_at != null) metrics.last_release = ver.release_at;
        if (ver.version != null) {
          metrics.version = ver.version;
          metrics.version_at = ver.version_at;
          metrics.version_source = 'github';
        }
        if (ver.url != null) {
          metrics.release_tag = ver.version;
          metrics.release_name = ver.name;
          metrics.release_notes = ver.notes;
          metrics.release_url = ver.url;
        }
      }
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e));
    }
  }
  const npmSources = agent.sources.filter((s) => s.kind === 'npm');
  const pypiSources = agent.sources.filter((s) => s.kind === 'pypi');
  const vscodeSources = agent.sources.filter((s) => s.kind === 'vscode');
  const jetbrainsSources = agent.sources.filter((s) => s.kind === 'jetbrains');
  const npmSrc: Source | undefined = npmSources.find((s) => s.is_primary) ?? npmSources[0];
  if (npmSrc) {
    try {
      const [n, v] = await Promise.all([
        collectNpm(npmSrc.identifier),
        collectNpmVersion(npmSrc.identifier),
      ]);
      Object.assign(metrics, n);
      if (v.version != null) {
        metrics.version = v.version;
        metrics.version_at = v.version_at;
        metrics.version_source = 'npm';
      }
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e));
    }
  }
  const pypiSrc = pypiSources.find((s) => s.is_primary) ?? pypiSources[0];
  if (pypiSrc) {
    try {
      const [p, v] = await Promise.all([
        collectPypi(pypiSrc.identifier),
        collectPypiVersion(pypiSrc.identifier),
      ]);
      Object.assign(metrics, p);
      if (v.version != null) {
        metrics.version = v.version;
        metrics.version_at = v.version_at;
        metrics.version_source = 'pypi';
      }
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e));
    }
  }
  const vscodeSrc = vscodeSources.find((s) => s.is_primary) ?? vscodeSources[0];
  if (vscodeSrc) {
    try {
      const v = await collectVscode(vscodeSrc.identifier);
      metrics.vscode_installs = v.vscode_installs;
      if (v.version != null) {
        metrics.version = v.version;
        metrics.version_at = v.version_at;
        metrics.version_source = 'vscode';
      }
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e));
    }
  }
  const jbSrc = jetbrainsSources.find((s) => s.is_primary) ?? jetbrainsSources[0];
  if (jbSrc) {
    try {
      Object.assign(metrics, await collectJetbrains(jbSrc.identifier));
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e));
    }
  }
  const orSrc = agent.sources.find((s) => s.kind === 'openrouter');
  if (orSrc) {
    try {
      const or = await collectOpenRouter(orSrc.identifier);
      if (or) Object.assign(metrics, or);
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e));
    }
  }
  const phSrc = agent.sources.find((s) => s.kind === 'phistory');
  if (phSrc) {
    try {
      const ph = await collectPhistory(phSrc.identifier);
      if (ph) Object.assign(metrics, ph);
    } catch (e) {
      errors.push(String(e instanceof Error ? e.message : e));
    }
  }
  return { agent, metrics, errors };
}
