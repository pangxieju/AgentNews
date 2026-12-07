/**
 * Phistory 系统提示词档案（https://phistory.cc）
 *
 * Phistory 每天归档 coding-agent CLI 的系统提示词 / 请求 trace，并提供
 * 机器可读目录 `captures/index.json`（1.3 MB 左右）。我们不复制提示词正文，
 * 只索引「哪个 agent 的最新提示词版本是什么、累计多少个版本、差异页在哪」，
 * 把正文留在 Phistory 原站 —— 口径与版权风险都更干净。
 *
 * 用途：
 * - 详情页「提示词档案」卡片：最新版本 / 更新时间 / 版本数 / 打开 diff
 * - 每日事件：提示词版本变化（prompt）
 * - 数据导出：/data/prompts.json
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Agent, Metrics } from '@agentnews/core';

const INDEX_URL = 'https://phistory.cc/captures/index.json';
const SITE = 'https://phistory.cc';
const TTL_MS = 60 * 60 * 1000;

type Capture = {
  agent_id: string;
  agent: string;
  version: string;
  variant_id: string;
  variant_label?: string;
  published_at?: string | null;
  captured_at?: string | null;
  prompt?: string;
  trace?: string;
  meta?: string;
};

type IndexAgent = {
  agent_id: string;
  agent: string;
  latest_version: string;
  latest_published_at?: string | null;
  latest_captured_at?: string | null;
  versions: number;
  snapshots: number;
};

type PhistoryIndex = {
  updated_at?: string;
  agents?: IndexAgent[];
  captures?: Capture[];
};

export type PromptEntry = {
  phistoryId: string;
  name: string;
  latestVersion: string;
  previousVersion: string | null;
  publishedAt: string | null;
  capturedAt: string | null;
  versions: number;
  snapshots: number;
  variants: string[];
  promptUrl: string | null;
  traceUrl: string | null;
  diffUrl: string | null;
};

export type PromptCatalog = {
  generated_at: string;
  source: { name: string; url: string; licenseNote: string };
  updated_at: string | null;
  agents: Record<string, PromptEntry>;
};

let cache: { at: number; index: PhistoryIndex } | null = null;

async function loadIndex(): Promise<PhistoryIndex> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.index;
  const res = await fetch(INDEX_URL, {
    headers: {
      'User-Agent': 'AgentNewsBot/1.0 (+https://agentnews-c5h.pages.dev)',
      Accept: 'application/json',
    },
  });
  if (!res.ok) throw new Error(`phistory: ${res.status}`);
  const index = (await res.json()) as PhistoryIndex;
  if (!index.agents?.length) throw new Error('phistory: empty catalog');
  cache = { at: Date.now(), index };
  return index;
}

/** 某个 phistory agent 的档案条目（用于每日指标 + 页面） */
export async function getPromptEntry(phistoryId: string): Promise<PromptEntry | null> {
  const index = await loadIndex();
  const agent = index.agents?.find((a) => a.agent_id === phistoryId);
  if (!agent) return null;
  const caps = (index.captures ?? []).filter((c) => c.agent_id === phistoryId);

  // default 变体是基线；没有 default 时退回该 agent 最新的一条
  const defaults = caps
    .filter((c) => c.variant_id === 'default')
    .sort((a, b) => String(a.published_at ?? '').localeCompare(String(b.published_at ?? '')));
  const latest = defaults[defaults.length - 1] ?? caps[caps.length - 1] ?? null;
  const prev = defaults.length >= 2 ? defaults[defaults.length - 2] : null;

  const abs = (p: string | undefined | null): string | null => (p ? `${SITE}/${p}` : null);
  const diffUrl =
    latest?.version && prev?.version
      ? `${SITE}/?agent=${encodeURIComponent(phistoryId)}&from=${encodeURIComponent(prev.version)}&to=${encodeURIComponent(latest.version)}`
      : latest?.version
        ? `${SITE}/?agent=${encodeURIComponent(phistoryId)}&range=latest`
        : null;

  return {
    phistoryId,
    name: agent.agent,
    latestVersion: agent.latest_version,
    previousVersion: prev?.version ?? null,
    publishedAt: agent.latest_published_at ?? latest?.published_at ?? null,
    capturedAt: agent.latest_captured_at ?? latest?.captured_at ?? null,
    versions: agent.versions,
    snapshots: agent.snapshots,
    variants: [...new Set(caps.map((c) => c.variant_id).filter(Boolean))],
    promptUrl: abs(latest?.prompt),
    traceUrl: abs(latest?.trace),
    diffUrl,
  };
}

/**
 * 单个 agent 的提示词指标。
 * identifier 是 Phistory 的 agent_id（如 claude-code / codex / pi）。
 */
export async function collectPhistory(identifier: string): Promise<Partial<Metrics> | null> {
  const entry = await getPromptEntry(identifier);
  if (!entry) return null;
  return {
    prompt_version: entry.latestVersion,
    prompt_version_at: entry.publishedAt ?? entry.capturedAt,
    prompt_versions: entry.versions,
    prompt_snapshots: entry.snapshots,
  };
}

/** 把 agents.yaml 里带 phistory 渠道的条目汇总成一份目录 */
export async function buildPromptCatalog(
  agents: Agent[],
  date: string,
): Promise<PromptCatalog> {
  const index = await loadIndex();
  const out: Record<string, PromptEntry> = {};
  for (const agent of agents) {
    const src = agent.sources.find((s) => s.kind === 'phistory');
    if (!src) continue;
    const entry = await getPromptEntry(src.identifier);
    if (entry) out[agent.slug] = entry;
  }
  return {
    generated_at: date,
    source: {
      name: 'Phistory',
      url: SITE,
      licenseNote:
        'Metadata and archive links only. Prompt text remains on phistory.cc and is not mirrored here.',
    },
    updated_at: index.updated_at ?? null,
    agents: out,
  };
}

/** 写当日目录 + latest.json（幂等） */
export async function writePromptCatalog(
  dir: string,
  date: string,
  agents: Agent[],
): Promise<{ path: string; catalog: PromptCatalog }> {
  const catalog = await buildPromptCatalog(agents, date);
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${date}.json`);
  const text = JSON.stringify(catalog, null, 2);
  await writeFile(path, text);
  await writeFile(join(dir, 'latest.json'), text);
  return { path, catalog };
}
