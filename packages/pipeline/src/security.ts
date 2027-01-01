import { join } from 'node:path';
import type { Agent } from '@agentnews/core';
import { fetchJson, writeDated } from './lib.js';

export type SecurityInfo = { package: string; ecosystem: string; advisories: number; malicious: number; latest: string | null; url: string };
const ECOSYSTEM: Partial<Record<string, string>> = { npm: 'npm', pypi: 'PyPI', crates: 'crates.io' };
type Target = { slug: string; name: string; ecosystem: string };
export function pickSecurityTargets(agents: Agent[]): Target[] {
  const out: Target[] = [];
  for (const a of agents) { const src = a.sources.find((s) => ECOSYSTEM[s.kind]); if (src) out.push({ slug: a.slug, name: src.identifier, ecosystem: ECOSYSTEM[src.kind]! }); }
  return out;
}
export async function collectSecurity(targets: Target[]): Promise<Record<string, SecurityInfo>> {
  if (!targets.length) return {};
  const data = await fetchJson<{ results: { vulns?: { id: string; modified: string }[] }[] }>('https://api.osv.dev/v1/querybatch', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'agentnews' },
    body: JSON.stringify({ queries: targets.map((t) => ({ package: { name: t.name, ecosystem: t.ecosystem } })) }), timeoutMs: 30_000, label: 'osv',
  });
  const out: Record<string, SecurityInfo> = {};
  targets.forEach((t, i) => {
    const vulns = data.results[i]?.vulns ?? [];
    out[t.slug] = { package: t.name, ecosystem: t.ecosystem, advisories: vulns.length, malicious: vulns.filter((v) => v.id.startsWith('MAL-')).length, latest: vulns.map((v) => v.modified).filter(Boolean).sort().at(-1) ?? null, url: `https://osv.dev/list?q=${encodeURIComponent(t.name)}&ecosystem=${encodeURIComponent(t.ecosystem)}` };
  });
  return out;
}
export const writeSecurity = (dataDir: string, date: string, info: Record<string, SecurityInfo>) => writeDated(join(dataDir, 'security'), date, { date, subjects: info });
