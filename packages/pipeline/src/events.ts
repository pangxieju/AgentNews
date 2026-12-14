import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Metrics, ScoreRow } from '@agentnews/core';
export type EventKind =
  | 'release'        // 发版（无版本号时按 release 时间判断）
  | 'version'        // 版本号变化
  | 'prompt'         // 系统提示词版本变化（Phistory）
  | 'listed'         // 首次收录
  | 'rank_jump'      // 排名跃迁 ≥5 位
  | 'newcomer';      // 出道 ≤180 天
export type AgentEvent = {
  slug: string;
  name: string;
  kind: EventKind;
  date: string;
  title: string;
  detail?: string;
  from?: number;
  to?: number;
};
const RANK_JUMP_THRESHOLD = 5;
export async function readSnapshotMetrics(
  snapshotsDir: string,
  date: string,
): Promise<Record<string, Metrics> | null> {
  try {
    const raw = await readFile(join(snapshotsDir, `${date}.jsonl`), 'utf8');
    const out: Record<string, Metrics> = {};
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      const row = JSON.parse(line) as { slug: string; metrics: Metrics };
      out[row.slug] = row.metrics ?? {};
    }
    return out;
  } catch {
    return null;
  }
}
export function diffEvents(
  today: string,
  currRows: ScoreRow[],
  prevRows: ScoreRow[] | null,
  prevMetrics: Record<string, Metrics> | null,
): AgentEvent[] {
  if (prevRows == null && prevMetrics == null) return [];
  const events: AgentEvent[] = [];
  const prevBySlug = new Map((prevRows ?? []).map((r) => [r.slug, r]));
  const isFirstRun = prevRows == null;
  for (const row of currRows) {
    const prev = prevBySlug.get(row.slug);
    if (!isFirstRun && !prev) {
      events.push({
        slug: row.slug,
        name: row.name,
        kind: 'listed',
        date: today,
        title: `新收录 ${row.name}`,
      });
    }
    const prevVer = prevMetrics?.[row.slug]?.version;
    const currVer = row.metrics.version;
    const versionChanged =
      typeof prevVer === 'string' &&
      prevVer.length > 0 &&
      typeof currVer === 'string' &&
      currVer.length > 0 &&
      currVer !== prevVer;
    if (versionChanged) {
      events.push({
        slug: row.slug,
        name: row.name,
        kind: 'version',
        date: today,
        title: `${row.name} 更新到 ${currVer}`,
        detail: `${prevVer} → ${currVer}`,
      });
    } else {
      const prevRel = prevMetrics?.[row.slug]?.last_release;
      const currRel = row.metrics.last_release;
      if (
        typeof prevRel === 'string' &&
        prevRel.length > 0 &&
        typeof currRel === 'string' &&
        currRel.length > 0 &&
        currRel !== prevRel
      ) {
        events.push({
          slug: row.slug,
          name: row.name,
          kind: 'release',
          date: today,
          title: `${row.name} 发布新版本`,
          detail: currRel.slice(0, 10),
        });
      }
    }
    const prevPrompt = prevMetrics?.[row.slug]?.prompt_version;
    const currPrompt = row.metrics.prompt_version;
    if (
      typeof prevPrompt === 'string' &&
      prevPrompt.length > 0 &&
      typeof currPrompt === 'string' &&
      currPrompt.length > 0 &&
      currPrompt !== prevPrompt
    ) {
      events.push({
        slug: row.slug,
        name: row.name,
        kind: 'prompt',
        date: today,
        title: `${row.name} 系统提示词更新到 ${currPrompt}`,
        detail: `${prevPrompt} → ${currPrompt}`,
      });
    }
    if (prev?.rank_in_form != null && row.rank_in_form != null) {
      const delta = prev.rank_in_form - row.rank_in_form;
      if (Math.abs(delta) >= RANK_JUMP_THRESHOLD) {
        events.push({
          slug: row.slug,
          name: row.name,
          kind: 'rank_jump',
          date: today,
          title: `${row.name} 排名 ${delta > 0 ? '上升' : '下降'} ${Math.abs(delta)} 位`,
          from: prev.rank_in_form,
          to: row.rank_in_form,
        });
      }
    }
    if (prev && row.flags.includes('newcomer') && !prev.flags?.includes('newcomer')) {
      events.push({
        slug: row.slug,
        name: row.name,
        kind: 'newcomer',
        date: today,
        title: `${row.name} 首次进入新秀榜`,
        detail: row.age_days != null ? `出道 ${row.age_days} 天` : undefined,
      });
    }
  }
  return events;
}
export async function writeEvents(dir: string, date: string, events: AgentEvent[]): Promise<string> {
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${date}.jsonl`);
  await writeFile(path, events.map((e) => JSON.stringify(e)).join('\n') + (events.length ? '\n' : ''));
  return path;
}
