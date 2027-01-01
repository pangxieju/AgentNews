import { join } from 'node:path';
import type { Metrics, ScoreRow } from '@agentnews/core';
import { readSnapshotMetrics as readSnap, writeText } from './lib.js';

export type EventKind = 'release' | 'version' | 'prompt' | 'listed' | 'rank_jump' | 'newcomer';
export type AgentEvent = { slug: string; name: string; kind: EventKind; date: string; title: string; detail?: string; from?: number; to?: number };
const RANK_JUMP = 5;
const changed = (a: unknown, b: unknown): boolean => typeof a === 'string' && a.length > 0 && typeof b === 'string' && b.length > 0 && a !== b;
export const readSnapshotMetrics = (snapshotsDir: string, date: string) => readSnap(snapshotsDir, date);
export function diffEvents(today: string, currRows: ScoreRow[], prevRows: ScoreRow[] | null, prevMetrics: Record<string, Metrics> | null): AgentEvent[] {
  if (prevRows == null && prevMetrics == null) return [];
  const events: AgentEvent[] = [], prevBySlug = new Map((prevRows ?? []).map((r) => [r.slug, r])), isFirstRun = prevRows == null;
  for (const row of currRows) {
    const prev = prevBySlug.get(row.slug), pm = prevMetrics?.[row.slug], base = { slug: row.slug, name: row.name, date: today };
    const push = (kind: EventKind, title: string, extra: Partial<AgentEvent> = {}) => events.push({ ...base, kind, title, ...extra });
    if (!isFirstRun && !prev) push('listed', `新收录 ${row.name}`);
    const prevVer = pm?.version, currVer = row.metrics.version;
    if (changed(prevVer, currVer)) push('version', `${row.name} 更新到 ${currVer}`, { detail: `${prevVer} → ${currVer}` });
    else if (changed(pm?.last_release, row.metrics.last_release)) push('release', `${row.name} 发布新版本`, { detail: String(row.metrics.last_release).slice(0, 10) });
    if (changed(pm?.prompt_version, row.metrics.prompt_version)) push('prompt', `${row.name} 系统提示词更新到 ${row.metrics.prompt_version}`, { detail: `${pm?.prompt_version} → ${row.metrics.prompt_version}` });
    if (prev?.rank_in_form != null && row.rank_in_form != null) { const delta = prev.rank_in_form - row.rank_in_form; if (Math.abs(delta) >= RANK_JUMP) push('rank_jump', `${row.name} 排名 ${delta > 0 ? '上升' : '下降'} ${Math.abs(delta)} 位`, { from: prev.rank_in_form, to: row.rank_in_form }); }
    if (prev && row.flags.includes('newcomer') && !prev.flags?.includes('newcomer')) push('newcomer', `${row.name} 首次进入新秀榜`, { detail: row.age_days != null ? `出道 ${row.age_days} 天` : undefined });
  }
  return events;
}
export const writeEvents = async (dir: string, date: string, events: AgentEvent[]): Promise<string> => { const path = join(dir, `${date}.jsonl`); await writeText(path, events.map((e) => JSON.stringify(e)).join('\n') + (events.length ? '\n' : '')); return path; };
