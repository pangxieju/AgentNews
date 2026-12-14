import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
export type AgentState = {
  started_at: string;
  agents: Record<
    string,
    {
      first_listed: string;
      last_seen: string;
    }
  >;
};
export function emptyState(today: string): AgentState {
  return { started_at: today, agents: {} };
}
export async function loadState(path: string): Promise<AgentState | null> {
  try {
    const raw = await readFile(path, 'utf8');
    const parsed = JSON.parse(raw) as Partial<AgentState>;
    if (!parsed || typeof parsed.started_at !== 'string' || !parsed.agents) return null;
    return parsed as AgentState;
  } catch {
    return null;
  }
}
export async function saveState(path: string, state: AgentState): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const agents = Object.fromEntries(
    Object.entries(state.agents).sort(([a], [b]) => a.localeCompare(b)),
  );
  await writeFile(path, `${JSON.stringify({ started_at: state.started_at, agents }, null, 2)}\n`);
}
export function mergeState(prev: AgentState | null, slugs: string[], today: string): AgentState {
  const base: AgentState = prev ?? emptyState(today);
  const agents = { ...base.agents };
  for (const slug of slugs) {
    const existing = base.agents[slug];
    agents[slug] = {
      first_listed: existing?.first_listed ?? today,
      last_seen: today,
    };
  }
  return { started_at: base.started_at, agents };
}
export function daysBetween(a: string, b: string): number {
  const ta = new Date(`${a}T00:00:00Z`).getTime();
  const tb = new Date(`${b}T00:00:00Z`).getTime();
  return Math.floor((tb - ta) / 86_400_000);
}
export function newcomerAgeDays(
  repoCreated: string | null,
  firstListed: string | null,
  startedAt: string | null,
  today: string,
): number | null {
  const ages: number[] = [];
  if (repoCreated) {
    const d = Math.floor(
      (new Date(`${today}T00:00:00Z`).getTime() - new Date(repoCreated).getTime()) / 86_400_000,
    );
    if (Number.isFinite(d) && d >= 0) ages.push(d);
  }
  if (firstListed && (!startedAt || firstListed > startedAt)) {
    ages.push(daysBetween(firstListed, today));
  }
  if (!ages.length) return null;
  return Math.min(...ages);
}
