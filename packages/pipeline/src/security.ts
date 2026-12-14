import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Agent } from '@agentnews/core';
export type SecurityInfo = {
  package: string;
  ecosystem: string;
  advisories: number;
  malicious: number;
  latest: string | null;
  url: string;
};
const ECOSYSTEM: Partial<Record<string, string>> = {
  npm: 'npm',
  pypi: 'PyPI',
  crates: 'crates.io',
};
export function pickSecurityTargets(agents: Agent[]): { slug: string; name: string; ecosystem: string }[] {
  const out: { slug: string; name: string; ecosystem: string }[] = [];
  for (const a of agents) {
    const src = a.sources.find((s) => ECOSYSTEM[s.kind]);
    if (!src) continue;
    out.push({ slug: a.slug, name: src.identifier, ecosystem: ECOSYSTEM[src.kind]! });
  }
  return out;
}
type OsvBatchResp = {
  results: { vulns?: { id: string; modified: string }[] }[];
};
export async function collectSecurity(
  targets: { slug: string; name: string; ecosystem: string }[],
): Promise<Record<string, SecurityInfo>> {
  if (!targets.length) return {};
  const res = await fetch('https://api.osv.dev/v1/querybatch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'User-Agent': 'agentnews' },
    body: JSON.stringify({
      queries: targets.map((t) => ({ package: { name: t.name, ecosystem: t.ecosystem } })),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`osv: ${res.status}`);
  const data = (await res.json()) as OsvBatchResp;
  const out: Record<string, SecurityInfo> = {};
  targets.forEach((t, i) => {
    const vulns = data.results[i]?.vulns ?? [];
    const malicious = vulns.filter((v) => v.id.startsWith('MAL-')).length;
    const latest = vulns
      .map((v) => v.modified)
      .filter(Boolean)
      .sort()
      .at(-1) ?? null;
    out[t.slug] = {
      package: t.name,
      ecosystem: t.ecosystem,
      advisories: vulns.length,
      malicious,
      latest,
      url: osvPackageUrl(t.name, t.ecosystem),
    };
  });
  return out;
}
function osvPackageUrl(name: string, ecosystem: string): string {
  const eco = ecosystem === 'PyPI' ? 'PyPI' : ecosystem === 'npm' ? 'npm' : ecosystem;
  return `https://osv.dev/list?q=${encodeURIComponent(name)}&ecosystem=${encodeURIComponent(eco)}`;
}
export async function writeSecurity(dataDir: string, date: string, info: Record<string, SecurityInfo>) {
  const path = join(dataDir, 'security', `${date}.json`);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify({ date, subjects: info }, null, 2)}\n`);
  return path;
}
