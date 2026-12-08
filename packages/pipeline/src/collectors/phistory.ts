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

export type PromptVersion = {
  version: string;
  publishedAt: string | null;
  /** 与上一版本的 diff；第一个版本为 null */
  diffUrl: string | null;
};

export type PromptDiffCategory = {
  key: string;
  added: number;
  removed: number;
};

export type PromptDiffSummary = {
  fromVersion: string;
  toVersion: string;
  addedLines: number;
  removedLines: number;
  addedChars: number;
  removedChars: number;
  sectionsAdded: string[];
  sectionsRemoved: string[];
  categories: PromptDiffCategory[];
  identical: boolean;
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
  /** 最近几个 default 变体版本（新→旧），供详情页时间线 */
  recentVersions: PromptVersion[];
  /** 结构级 diff 摘要（不存正文）：行数、小节、能力关键词 */
  diffSummary: PromptDiffSummary | null;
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
const entryCache = new Map<string, { at: number; entry: PromptEntry | null }>();
const promptTextCache = new Map<string, string | null>();

const DIFF_CATEGORIES: Record<string, string[]> = {
  tools: ['tool', 'tools', 'tool call', 'tool calls', 'function call', 'function calls'],
  planning: ['plan', 'planning', 'todo', 'checklist', 'step', 'steps'],
  safety: ['safety', 'safe', 'refuse', 'refusal', 'harmful', 'security'],
  format: ['format', 'formatting', 'markdown', 'concise', 'style', 'output'],
  testing: ['test', 'tests', 'testing', 'verify', 'verification', 'validate'],
  memory: ['memory', 'remember', 'context', 'recall'],
  delegation: ['subagent', 'subagents', 'delegate', 'delegation', 'parallel'],
  permissions: ['permission', 'permissions', 'approve', 'approval', 'deny', 'denied'],
};

const countTerm = (text: string, term: string): number => {
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`\\b${escaped}\\b`, 'gi');
  return text.match(re)?.length ?? 0;
};

/** 结构级摘要：只保留计数、小节标题和能力关键词，不保存正文 */
function summarizeDiff(
  oldText: string,
  newText: string,
  fromVersion: string,
  toVersion: string,
): PromptDiffSummary {
  const toLines = (t: string): string[] =>
    t
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
  const counts = (lines: string[], target: Map<string, number>, sign: 1 | -1) => {
    for (const line of lines) target.set(line, (target.get(line) ?? 0) + sign);
  };
  const lineDelta = (a: string, b: string) => {
    const oldLines = toLines(a);
    const newLines = toLines(b);
    const delta = new Map<string, number>();
    counts(oldLines, delta, -1);
    counts(newLines, delta, 1);
    let addedLines = 0;
    let removedLines = 0;
    let addedChars = 0;
    let removedChars = 0;
    for (const [line, d] of delta) {
      if (d > 0) {
        addedLines += d;
        addedChars += line.length * d;
      } else if (d < 0) {
        removedLines += -d;
        removedChars += line.length * -d;
      }
    }
    return { addedLines, removedLines, addedChars, removedChars };
  };
  const headings = (text: string): string[] => {
    const out = new Set<string>();
    for (const line of toLines(text)) {
      const m = line.match(/^#{1,3}\s+(.+)$/);
      if (!m) continue;
      const title = m[1]!.trim();
      if (!title || title.length > 80) continue;
      if (/^block\s+\d+/i.test(title)) continue;
      out.add(title);
    }
    return [...out];
  };
  const oldHeadings = new Set(headings(oldText));
  const newHeadings = new Set(headings(newText));
  const sectionsAdded = [...newHeadings].filter((s) => !oldHeadings.has(s)).slice(0, 8);
  const sectionsRemoved = [...oldHeadings].filter((s) => !newHeadings.has(s)).slice(0, 8);
  const lowerOld = oldText.toLowerCase();
  const lowerNew = newText.toLowerCase();
  const categories: PromptDiffCategory[] = [];
  for (const [key, terms] of Object.entries(DIFF_CATEGORIES)) {
    let added = 0;
    let removed = 0;
    for (const term of terms) {
      const a = countTerm(lowerNew, term);
      const r = countTerm(lowerOld, term);
      if (a > r) added += a - r;
      else if (r > a) removed += r - a;
    }
    if (added !== 0 || removed !== 0) categories.push({ key, added, removed });
  }
  categories.sort((a, b) => Math.abs(b.added - b.removed) - Math.abs(a.added - a.removed));
  const d = lineDelta(oldText, newText);
  return {
    fromVersion,
    toVersion,
    ...d,
    sectionsAdded,
    sectionsRemoved,
    categories: categories.slice(0, 8),
    identical: d.addedLines === 0 && d.removedLines === 0,
  };
}

async function fetchPromptText(url: string): Promise<string | null> {
  if (promptTextCache.has(url)) return promptTextCache.get(url) ?? null;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'AgentNewsBot/1.0 (+https://agentnews-c5h.pages.dev)' },
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) {
      promptTextCache.set(url, null);
      return null;
    }
    const text = await res.text();
    promptTextCache.set(url, text);
    return text;
  } catch {
    promptTextCache.set(url, null);
    return null;
  }
}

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
  const cached = entryCache.get(phistoryId);
  if (cached && Date.now() - cached.at < TTL_MS) return cached.entry;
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

  // 版本时间线：同一版本可能有多次抓取，按版本去重（保留最后一次）
  const byVersion = new Map<string, Capture>();
  for (const c of defaults) byVersion.set(c.version, c);
  const ordered = [...byVersion.values()].sort((a, b) =>
    String(a.published_at ?? '').localeCompare(String(b.published_at ?? '')),
  );
  const recentVersions: PromptVersion[] = ordered.slice(-6).map((c, i, arr) => {
    const before = i > 0 ? arr[i - 1] : null;
    return {
      version: c.version,
      publishedAt: c.published_at ?? null,
      diffUrl: before
        ? `${SITE}/?agent=${encodeURIComponent(phistoryId)}&from=${encodeURIComponent(before.version)}&to=${encodeURIComponent(c.version)}`
        : null,
    };
  });

  const abs = (p: string | undefined | null): string | null => (p ? `${SITE}/${p}` : null);
  const diffUrl =
    latest?.version && prev?.version
      ? `${SITE}/?agent=${encodeURIComponent(phistoryId)}&from=${encodeURIComponent(prev.version)}&to=${encodeURIComponent(latest.version)}`
      : latest?.version
        ? `${SITE}/?agent=${encodeURIComponent(phistoryId)}&range=latest`
        : null;

  // 只抓「最近两个 default 版本」的正文做结构摘要；正文不落盘
  let diffSummary: PromptDiffSummary | null = null;
  if (latest?.prompt && prev?.prompt) {
    const [newText, oldText] = await Promise.all([
      fetchPromptText(abs(latest.prompt)!),
      fetchPromptText(abs(prev.prompt)!),
    ]);
    if (newText && oldText) {
      diffSummary = summarizeDiff(oldText, newText, prev.version, latest.version);
    }
  }

  const entry: PromptEntry = {
    phistoryId,
    name: agent.agent,
    latestVersion: agent.latest_version,
    previousVersion: prev?.version ?? null,
    publishedAt: agent.latest_published_at ?? latest?.published_at ?? null,
    capturedAt: agent.latest_captured_at ?? latest?.captured_at ?? null,
    versions: agent.versions,
    snapshots: agent.snapshots,
    variants: [...new Set(caps.map((c) => c.variant_id).filter(Boolean))],
    recentVersions,
    diffSummary,
    promptUrl: abs(latest?.prompt),
    traceUrl: abs(latest?.trace),
    diffUrl,
  };
  entryCache.set(phistoryId, { at: Date.now(), entry });
  return entry;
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

/** 写当日目录（幂等） */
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
  return { path, catalog };
}
