import type { Agent, Metrics } from '@agentnews/core';
import { fetchJson, writeDated } from '../lib.js';

const INDEX_URL = 'https://phistory.cc/captures/index.json', SITE = 'https://phistory.cc', TTL_MS = 60 * 60 * 1000, UA = 'AgentNewsBot/1.0 (+https://agentnews-c5h.pages.dev)';
type Capture = { agent_id: string; agent: string; version: string; variant_id: string; variant_label?: string; published_at?: string | null; captured_at?: string | null; prompt?: string; trace?: string; meta?: string };
type IndexAgent = { agent_id: string; agent: string; latest_version: string; latest_published_at?: string | null; latest_captured_at?: string | null; versions: number; snapshots: number };
type PhistoryIndex = { updated_at?: string; agents?: IndexAgent[]; captures?: Capture[] };
export type PromptVersion = { version: string; publishedAt: string | null; diffUrl: string | null };
export type PromptDiffCategory = { key: string; added: number; removed: number };
export type PromptDiffSummary = { fromVersion: string; toVersion: string; addedLines: number; removedLines: number; addedChars: number; removedChars: number; sectionsAdded: string[]; sectionsRemoved: string[]; categories: PromptDiffCategory[]; identical: boolean };
export type PromptEntry = { phistoryId: string; name: string; latestVersion: string; previousVersion: string | null; publishedAt: string | null; capturedAt: string | null; versions: number; snapshots: number; variants: string[]; recentVersions: PromptVersion[]; diffSummary: PromptDiffSummary | null; promptUrl: string | null; traceUrl: string | null; diffUrl: string | null };
export type PromptCatalog = { generated_at: string; source: { name: string; url: string; licenseNote: string }; updated_at: string | null; agents: Record<string, PromptEntry> };
let cache: { at: number; index: PhistoryIndex } | null = null;
const entryCache = new Map<string, { at: number; entry: PromptEntry | null }>(), promptTextCache = new Map<string, string | null>();
const DIFF_CATEGORIES: Record<string, string[]> = {
  tools: ['tool', 'tools', 'tool call', 'tool calls', 'function call', 'function calls'], planning: ['plan', 'planning', 'todo', 'checklist', 'step', 'steps'],
  safety: ['safety', 'safe', 'refuse', 'refusal', 'harmful', 'security'], format: ['format', 'formatting', 'markdown', 'concise', 'style', 'output'],
  testing: ['test', 'tests', 'testing', 'verify', 'verification', 'validate'], memory: ['memory', 'remember', 'context', 'recall'],
  delegation: ['subagent', 'subagents', 'delegate', 'delegation', 'parallel'], permissions: ['permission', 'permissions', 'approve', 'approval', 'deny', 'denied'],
};
const countTerm = (text: string, term: string): number => text.match(new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi'))?.length ?? 0;
const toLines = (t: string) => t.split(/\r?\n/).map((l) => l.trimEnd()).filter((l) => l.trim().length > 0);
function summarizeDiff(oldText: string, newText: string, fromVersion: string, toVersion: string): PromptDiffSummary {
  const delta = new Map<string, number>();
  for (const l of toLines(oldText)) delta.set(l, (delta.get(l) ?? 0) - 1);
  for (const l of toLines(newText)) delta.set(l, (delta.get(l) ?? 0) + 1);
  let addedLines = 0, removedLines = 0, addedChars = 0, removedChars = 0;
  for (const [line, d] of delta) { if (d > 0) { addedLines += d; addedChars += line.length * d; } else if (d < 0) { removedLines += -d; removedChars += line.length * -d; } }
  const headings = (text: string): Set<string> => { const out = new Set<string>(); for (const line of toLines(text)) { const title = line.match(/^#{1,3}\s+(.+)$/)?.[1]?.trim(); if (title && title.length <= 80 && !/^block\s+\d+/i.test(title)) out.add(title); } return out; };
  const oldHeadings = headings(oldText), newHeadings = headings(newText), lowerOld = oldText.toLowerCase(), lowerNew = newText.toLowerCase(), categories: PromptDiffCategory[] = [];
  for (const [key, terms] of Object.entries(DIFF_CATEGORIES)) {
    let added = 0, removed = 0;
    for (const term of terms) { const a = countTerm(lowerNew, term), r = countTerm(lowerOld, term); if (a > r) added += a - r; else if (r > a) removed += r - a; }
    if (added !== 0 || removed !== 0) categories.push({ key, added, removed });
  }
  categories.sort((a, b) => Math.abs(b.added - b.removed) - Math.abs(a.added - a.removed));
  return { fromVersion, toVersion, addedLines, removedLines, addedChars, removedChars, sectionsAdded: [...newHeadings].filter((s) => !oldHeadings.has(s)).slice(0, 8), sectionsRemoved: [...oldHeadings].filter((s) => !newHeadings.has(s)).slice(0, 8), categories: categories.slice(0, 8), identical: addedLines === 0 && removedLines === 0 };
}
async function fetchPromptText(url: string): Promise<string | null> {
  if (promptTextCache.has(url)) return promptTextCache.get(url) ?? null;
  try { const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(25_000) }); const text = res.ok ? await res.text() : null; promptTextCache.set(url, text); return text; }
  catch { promptTextCache.set(url, null); return null; }
}
async function loadIndex(): Promise<PhistoryIndex> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.index;
  const index = await fetchJson<PhistoryIndex>(INDEX_URL, { headers: { 'User-Agent': UA, Accept: 'application/json' }, label: 'phistory' });
  if (!index.agents?.length) throw new Error('phistory: empty catalog');
  cache = { at: Date.now(), index }; return index;
}
export async function getPromptEntry(phistoryId: string): Promise<PromptEntry | null> {
  const cached = entryCache.get(phistoryId);
  if (cached && Date.now() - cached.at < TTL_MS) return cached.entry;
  const index = await loadIndex(), agent = index.agents?.find((a) => a.agent_id === phistoryId);
  if (!agent) return null;
  const caps = (index.captures ?? []).filter((c) => c.agent_id === phistoryId);
  const defaults = caps.filter((c) => c.variant_id === 'default').sort((a, b) => String(a.published_at ?? '').localeCompare(String(b.published_at ?? '')));
  const latest = defaults[defaults.length - 1] ?? caps[caps.length - 1] ?? null, prev = defaults.length >= 2 ? defaults[defaults.length - 2] : null;
  const byVersion = new Map<string, Capture>(); for (const c of defaults) byVersion.set(c.version, c);
  const ordered = [...byVersion.values()].sort((a, b) => String(a.published_at ?? '').localeCompare(String(b.published_at ?? '')));
  const diffLink = (from: string, to: string) => `${SITE}/?agent=${encodeURIComponent(phistoryId)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const recentVersions: PromptVersion[] = ordered.slice(-6).map((c, i, arr) => ({ version: c.version, publishedAt: c.published_at ?? null, diffUrl: i > 0 ? diffLink(arr[i - 1]!.version, c.version) : null }));
  const abs = (p: string | undefined | null): string | null => (p ? `${SITE}/${p}` : null);
  const diffUrl = latest?.version && prev?.version ? diffLink(prev.version, latest.version) : latest?.version ? `${SITE}/?agent=${encodeURIComponent(phistoryId)}&range=latest` : null;
  let diffSummary: PromptDiffSummary | null = null;
  if (latest?.prompt && prev?.prompt) { const [newText, oldText] = await Promise.all([fetchPromptText(abs(latest.prompt)!), fetchPromptText(abs(prev.prompt)!)]); if (newText && oldText) diffSummary = summarizeDiff(oldText, newText, prev.version, latest.version); }
  const entry: PromptEntry = { phistoryId, name: agent.agent, latestVersion: agent.latest_version, previousVersion: prev?.version ?? null, publishedAt: agent.latest_published_at ?? latest?.published_at ?? null, capturedAt: agent.latest_captured_at ?? latest?.captured_at ?? null, versions: agent.versions, snapshots: agent.snapshots, variants: [...new Set(caps.map((c) => c.variant_id).filter(Boolean))], recentVersions, diffSummary, promptUrl: abs(latest?.prompt), traceUrl: abs(latest?.trace), diffUrl };
  entryCache.set(phistoryId, { at: Date.now(), entry }); return entry;
}
export async function collectPhistory(identifier: string): Promise<Partial<Metrics> | null> {
  const entry = await getPromptEntry(identifier); if (!entry) return null;
  return { prompt_version: entry.latestVersion, prompt_version_at: entry.publishedAt ?? entry.capturedAt, prompt_versions: entry.versions, prompt_snapshots: entry.snapshots };
}
export async function buildPromptCatalog(agents: Agent[], date: string): Promise<PromptCatalog> {
  const index = await loadIndex(), out: Record<string, PromptEntry> = {};
  for (const agent of agents) { const src = agent.sources.find((s) => s.kind === 'phistory'); if (!src) continue; const entry = await getPromptEntry(src.identifier); if (entry) out[agent.slug] = entry; }
  return { generated_at: date, source: { name: 'Phistory', url: SITE, licenseNote: 'Metadata and archive links only. Prompt text remains on phistory.cc and is not mirrored here.' }, updated_at: index.updated_at ?? null, agents: out };
}
export async function writePromptCatalog(dir: string, date: string, agents: Agent[]) {
  const catalog = await buildPromptCatalog(agents, date), path = await writeDated(dir, date, catalog, 'json', { newline: false });
  return { path, catalog };
}
