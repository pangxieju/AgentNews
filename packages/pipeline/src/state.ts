import { readJsonOr, sortObj, writeJson } from './lib.js';

export type AgentState = { started_at: string; agents: Record<string, { first_listed: string; last_seen: string }> };
export const emptyState = (today: string): AgentState => ({ started_at: today, agents: {} });
export async function loadState(path: string): Promise<AgentState | null> {
  const parsed = await readJsonOr<Partial<AgentState> | null>(path, null);
  return parsed && typeof parsed.started_at === 'string' && parsed.agents ? (parsed as AgentState) : null;
}
export const saveState = async (path: string, state: AgentState): Promise<void> => { await writeJson(path, { started_at: state.started_at, agents: sortObj(state.agents, (a, b) => a.localeCompare(b)) }); };
export function mergeState(prev: AgentState | null, slugs: string[], today: string): AgentState {
  const base = prev ?? emptyState(today), agents = { ...base.agents };
  for (const slug of slugs) agents[slug] = { first_listed: base.agents[slug]?.first_listed ?? today, last_seen: today };
  return { started_at: base.started_at, agents };
}
export const daysBetween = (a: string, b: string): number => Math.floor((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86_400_000);
export function newcomerAgeDays(repoCreated: string | null, firstListed: string | null, startedAt: string | null, today: string): number | null {
  const ages: number[] = [];
  if (repoCreated) { const d = Math.floor((new Date(`${today}T00:00:00Z`).getTime() - new Date(repoCreated).getTime()) / 86_400_000); if (Number.isFinite(d) && d >= 0) ages.push(d); }
  if (firstListed && (!startedAt || firstListed > startedAt)) ages.push(daysBetween(firstListed, today));
  return ages.length ? Math.min(...ages) : null;
}
