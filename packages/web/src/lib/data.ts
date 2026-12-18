import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BenchAgentStat, BenchBoard, BenchIndex, BenchIndexEntry, ScoreRow } from '@agentnews/core';
import { parse } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const DATA_DIR = join(ROOT, 'data');
const AGENTS_YAML = join(ROOT, 'agents.yaml');
const ICONS_MANIFEST = join(DATA_DIR, 'icons.json');
const ICONS_DIR = join(ROOT, 'packages', 'web', 'public', 'icons');
const SCORES_DIR = join(DATA_DIR, 'scores');
const ARCHIVE_DIR = join(DATA_DIR, 'archive');
const SNAPSHOT_DIR = join(DATA_DIR, 'snapshots');
const EVENTS_DIR = join(DATA_DIR, 'events');
const SECURITY_DIR = join(DATA_DIR, 'security');
const BENCH_FILE = join(DATA_DIR, 'bench', 'latest.json');
const BENCH_HISTORY_DIR = join(DATA_DIR, 'bench', 'history');
const EXTERNAL_FILE = join(DATA_DIR, 'external', 'latest.json');
const USAGE_DIR = join(DATA_DIR, 'usage');
const MODELS_DIR = join(DATA_DIR, 'models');
const HARDWARE_DIR = join(DATA_DIR, 'hardware');
const PROMPTS_DIR = join(DATA_DIR, 'prompts');
function readJson<T>(path: string): T | null {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return null;
  }
}
function latestFile(dir: string, ext = '.json'): string | null {
  if (!existsSync(dir)) return null;
  const files = readdirSync(dir).filter((f) => f.endsWith(ext)).sort();
  return files.length ? files[files.length - 1]! : null;
}
function readJsonDir<T>(dir: string, desc = false): T[] {
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  if (desc) files.reverse();
  return files.map((f) => readJson<T>(join(dir, f))).filter((x): x is T => x != null);
}
type ScoreFile = { date: string; version: string; rows: ScoreRow[] };
export function loadLatestScores(): ScoreFile | null {
  const f = latestFile(SCORES_DIR);
  return f ? readJson<ScoreFile>(join(SCORES_DIR, f)) : null;
}
export type BenchModel = { id: string; label: string; pooled?: boolean };
export type BenchFile = {
  generated_at: string;
  source: { kind: string; name: string; url: string };
  models: BenchModel[];
  boards: BenchBoard[];
  index?: BenchIndex;
};
export function loadBench(): BenchFile | null {
  return readJson<BenchFile>(BENCH_FILE);
}
export type BenchHistoryEntry = {
  agent: string;
  label: string;
  index: number;
  ciLow: number;
  ciHigh: number;
  rank: number | null;
  tied: boolean;
  components: number;
  costPerTask: number | null;
  timePerTask: number | null;
  trials: number;
};
export type BenchHistoryFile = {
  date: string;
  generated_at: string;
  version: string;
  entries: BenchHistoryEntry[];
};
export function loadBenchHistory(): BenchHistoryFile[] {
  if (!existsSync(BENCH_HISTORY_DIR)) return [];
  return readdirSync(BENCH_HISTORY_DIR)
    .filter((f) => f.endsWith('.json'))
    .sort()
    .map((f) => readJson<BenchHistoryFile>(join(BENCH_HISTORY_DIR, f)))
    .filter((x): x is BenchHistoryFile => x != null);
}
export function loadBenchIndexEntry(slug: string): BenchIndexEntry | null {
  return loadBench()?.index?.entries.find((e) => e.agent === slug) ?? null;
}
export type ExternalSource = { id: string; name: string; url: string; metric: string };
export type ExternalResult = {
  source: string;
  label: string;
  model: string;
  value: number;
  ci: number | null;
  date: string | null;
  entries: number;
  url: string;
};
export type ExternalFile = {
  fetched_at: string;
  sources: ExternalSource[];
  agents: Record<string, ExternalResult[]>;
  unmatched: Record<string, number>;
};
export function loadExternal(): ExternalFile | null {
  return readJson<ExternalFile>(EXTERNAL_FILE);
}
export function loadBenchAgent(slug: string): { board: BenchBoard; agent: BenchAgentStat } | null {
  const b = loadBench();
  if (!b) return null;
  const boards = [...b.boards].sort((x, y) => (x.model === 'all' ? -1 : y.model === 'all' ? 1 : 0));
  for (const board of boards) {
    const agent = board.agents.find((a) => a.agent === slug);
    if (agent) return { board, agent };
  }
  return null;
}
let _allScores: ScoreFile[] | null = null;
let _allScoresKey = '';
export function loadAllScores(): ScoreFile[] {
  const files = existsSync(SCORES_DIR)
    ? readdirSync(SCORES_DIR).filter((f) => f.endsWith('.json')).sort()
    : [];
  const key = `${files.length}:${files[files.length - 1] ?? ''}`;
  if (_allScores && key === _allScoresKey) return _allScores;
  _allScores = readJsonDir<ScoreFile>(SCORES_DIR, true);
  _allScoresKey = key;
  return _allScores;
}
type ArchiveFile = {
  period: 'week' | 'month';
  label: string;
  end: string;
  version: string;
  rows: ScoreRow[];
};
export function loadArchives(): ArchiveFile[] {
  return readJsonDir<ArchiveFile>(ARCHIVE_DIR, true);
}
export function loadArchive(label: string): ArchiveFile | null {
  return readJson<ArchiveFile>(join(ARCHIVE_DIR, `${label}.json`));
}
type HistoryPoint = {
  date: string;
  score: number | null;
  stars: number | null;
  rank_in_form: number | null;
  tokens_week: number | null;
  tokens_month: number | null;
};
export function loadHistory(slug: string): HistoryPoint[] {
  return loadAllScores()
    .slice()
    .reverse()
    .map((f) => {
      const r = f.rows.find((x) => x.slug === slug);
      return {
        date: f.date,
        score: r?.score ?? null,
        stars: r?.metrics?.stars ?? null,
        rank_in_form: r?.rank_in_form ?? null,
        tokens_week:
          typeof r?.metrics?.openrouter_tokens_week === 'number'
            ? r.metrics.openrouter_tokens_week
            : null,
        tokens_month:
          typeof r?.metrics?.openrouter_tokens_month === 'number'
            ? r.metrics.openrouter_tokens_month
            : null,
      };
    });
}
function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function rankBaselines(daysAgo: 7 | 30): {
  date: string | null;
  ranks: Record<string, number>;
} {
  const all = loadAllScores(); // 倒序：最新在前
  const latest = all[0];
  if (!latest) return { date: null, ranks: {} };
  const target = addDays(latest.date, -daysAgo);
  let base: ScoreFile | null = null;
  for (const f of all) {
    if (f.date <= target) {
      base = f;
      break;
    }
  }
  const ranks: Record<string, number> = {};
  if (base) {
    for (const r of base.rows) {
      if (r.rank_in_form != null) ranks[r.slug] = r.rank_in_form;
    }
  }
  return { date: base?.date ?? null, ranks };
}
export type ModelUsage = {
  rank: number;
  id: string;
  name: string;
  variantTag: string | null;
  author: string;
  authorName: string;
  tokens: number;
  requests: number;
  share: number;
  change: number | null;
  contextLength: number | null;
  promptPrice: number | null;
  completionPrice: number | null;
  openWeight: boolean | null;
};
export type ModelAuthor = {
  author: string;
  name: string;
  tokens: number;
  share: number;
  models: number;
};
export type ModelSnapshot = {
  generated_at: string;
  source: { name: string; url: string; note: string };
  windows: Record<UsageWindow, { total_tokens: number; count: number; top: ModelUsage[] }>;
  authors: Record<UsageWindow, ModelAuthor[]>;
};
export function loadModels(): ModelSnapshot | null {
  const f = latestFile(MODELS_DIR);
  return f ? readJson<ModelSnapshot>(join(MODELS_DIR, f)) : null;
}
export type ModelIconMeta = { file: string; source?: string; login?: string };
export function loadModelIcons(): Record<string, ModelIconMeta> {
  return readJson<Record<string, ModelIconMeta>>(join(DATA_DIR, 'model-icons.json')) ?? {};
}
export type BenchIconMeta = {
  file: string;
  label?: string;
  color?: string | { light?: string; dark?: string } | null;
  source?: string;
  url?: string;
};
export function loadBenchIcons(): Record<string, BenchIconMeta> {
  return readJson<Record<string, BenchIconMeta>>(join(DATA_DIR, 'bench-icons.json')) ?? {};
}
export type UsageWindow = 'day' | 'week' | 'month';
export type UsageApp = {
  rank: number | null;
  appId: number;
  slug: string | null;
  title: string;
  categories: string[];
  tokens: number;
  requests: number;
  share: number | null;
  change: number | null;
};
export type UsageAgent = {
  slug: string;
  name: string;
  form: string;
  oss_bucket: string;
  appId: number;
  appSlug: string | null;
  title: string;
  categories: string[];
  tokens: Record<UsageWindow, number>;
  requests: Record<UsageWindow, number>;
  rank: Record<UsageWindow, number | null>;
  share: Record<UsageWindow, number | null>;
};
export type UsageSnapshot = {
  generated_at: string;
  source: { name: string; url: string; note: string };
  windows: Record<
    UsageWindow,
    { total_tokens: number; count: number; top: UsageApp[] }
  >;
  agents: Record<string, UsageAgent>;
};
export function loadUsage(): UsageSnapshot | null {
  const files = existsSync(USAGE_DIR)
    ? readdirSync(USAGE_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort()
    : [];
  const f = files[files.length - 1] ?? latestFile(USAGE_DIR);
  return f ? readJson<UsageSnapshot>(join(USAGE_DIR, f)) : null;
}
export function loadUsageHistory(limit = 30): UsageSnapshot[] {
  if (!existsSync(USAGE_DIR)) return [];
  const files = readdirSync(USAGE_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort()
    .slice(-limit);
  const byDate = new Map<string, UsageSnapshot>();
  for (const f of files) {
    const snapshot = readJson<UsageSnapshot>(join(USAGE_DIR, f));
    if (snapshot) byDate.set(snapshot.generated_at, snapshot);
  }
  return [...byDate.values()].sort((a, b) => a.generated_at.localeCompare(b.generated_at));
}
export type HardwareQuote = {
  median: number;
  min: number;
  p25: number;
  p75: number;
  max: number;
  count: number;
  spotMedian: number | null;
  spotCount: number;
};
export type HardwareHost = {
  ramGb: number | null;
  diskGb: number | null;
  diskBwMbs: number | null;
  cpuCores: number | null;
  netDownMbps: number | null;
  netUpMbps: number | null;
};
export type HardwareCloud = {
  ramGbPerGpu: number | null;
  diskGbPerGpu: number | null;
  diskBwMbs: number | null;
  netDownMbps: number | null;
};
export type HardwareModelSnapshot = {
  id: string;
  name: string;
  vendor: string;
  category: string;
  memoryGb: number | null;
  memoryType?: string | null;
  memoryBandwidthGbs?: number | null;
  tdpW?: number | null;
  releaseYear?: number | null;
  quote: HardwareQuote | null;
  runpod: number | null;
  host?: HardwareHost | null;
};
export type HardwareSnapshot = {
  generated_at: string;
  source: { name: string; url: string; note: string };
  cloud?: HardwareCloud;
  models: HardwareModelSnapshot[];
};
export type Bilingual = { zh: string; en: string };
export type HardwareMemoryItem = {
  id: string;
  name: string;
  vendor: string;
  type: string;
  capacityGb: number | null;
  bandwidthGbs: number | null;
  useCase: Bilingual;
  note?: Bilingual;
};
export type HardwareStorageItem = {
  id: string;
  name: string;
  vendor: string;
  formFactor: string;
  interface: string;
  capacityTb: number | null;
  seqReadMbs: number | null;
  seqWriteMbs: number | null;
  enduranceTbw: number | null;
  useCase: Bilingual;
};
export type HardwareLaptopItem = {
  id: string;
  name: string;
  vendor: string;
  gpu: string;
  gpuMemoryGb: number | null;
  npuTops: number | null;
  memoryGb: number | null;
  memoryType: string;
  storageTb: number | null;
  weightKg: number | null;
  priceFromUsd: number | null;
  releaseYear: number | null;
  note?: Bilingual;
};
export type HardwareAcceleratorItem = {
  id: string;
  name: string;
  vendor: string;
  category: string;
  memoryGb: number | null;
  memoryType: string;
  memoryBandwidthGbs: number | null;
  fp16Tflops: number | null;
  tdpW: number | null;
  releaseYear: number | null;
  note?: Bilingual;
};
export type HardwareCatalog = {
  updated_at: string;
  note?: string;
  memory: HardwareMemoryItem[];
  storage: HardwareStorageItem[];
  laptops: HardwareLaptopItem[];
  accelerators: HardwareAcceleratorItem[];
};
export function loadHardware(): HardwareSnapshot | null {
  if (!existsSync(HARDWARE_DIR)) return null;
  const files = readdirSync(HARDWARE_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
  const f = files[files.length - 1];
  return f ? readJson<HardwareSnapshot>(join(HARDWARE_DIR, f)) : null;
}
export function loadHardwareCatalog(): HardwareCatalog | null {
  return readJson<HardwareCatalog>(join(HARDWARE_DIR, 'catalog.json'));
}
export function loadHardwareHistory(limit = 90): HardwareSnapshot[] {
  if (!existsSync(HARDWARE_DIR)) return [];
  const files = readdirSync(HARDWARE_DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort()
    .slice(-limit);
  const byDate = new Map<string, HardwareSnapshot>();
  for (const f of files) {
    const snapshot = readJson<HardwareSnapshot>(join(HARDWARE_DIR, f));
    if (snapshot) byDate.set(snapshot.generated_at, snapshot);
  }
  return [...byDate.values()].sort((a, b) => a.generated_at.localeCompare(b.generated_at));
}
export type PromptVersion = {
  version: string;
  publishedAt: string | null;
  diffUrl: string | null;
};
export type PromptDiffCategory = { key: string; added: number; removed: number };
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
  recentVersions?: PromptVersion[];
  diffSummary?: PromptDiffSummary | null;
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
export function loadPrompts(): PromptCatalog | null {
  const f = latestFile(PROMPTS_DIR);
  return f ? readJson<PromptCatalog>(join(PROMPTS_DIR, f)) : null;
}
type VersionEntry = {
  date: string;
  version: string;
  version_at: string | null;
  source: string | null;
};
let _versions: Record<string, VersionEntry[]> | null = null;
export function loadVersionHistory(slug: string): VersionEntry[] {
  if (!_versions) {
    const out: Record<string, VersionEntry[]> = {};
    if (existsSync(SNAPSHOT_DIR)) {
      for (const f of readdirSync(SNAPSHOT_DIR).filter((x) => x.endsWith('.jsonl')).sort()) {
        const date = f.slice(0, 10);
        let raw = '';
        try {
          raw = readFileSync(join(SNAPSHOT_DIR, f), 'utf8');
        } catch {
          continue;
        }
        for (const line of raw.split('\n')) {
          if (!line.trim()) continue;
          let row: { slug?: string; metrics?: { version?: unknown; version_at?: unknown; version_source?: unknown } };
          try {
            row = JSON.parse(line);
          } catch {
            continue;
          }
          const v = row.metrics?.version;
          if (typeof v !== 'string' || !v || !row.slug) continue;
          let list = out[row.slug];
          if (!list) {
            list = [];
            out[row.slug] = list;
          }
          if (list.length && list[list.length - 1]!.version === v) continue;
          list.push({
            date,
            version: v,
            version_at: typeof row.metrics?.version_at === 'string' ? row.metrics.version_at : null,
            source: typeof row.metrics?.version_source === 'string' ? row.metrics.version_source : null,
          });
        }
      }
    }
    _versions = out;
  }
  return _versions[slug] ?? [];
}
type AgentMeta = {
  name: string;
  vendor: string | null;
  homepage: string | null;
  license: string | null;
  note: string | null;
  sources: Array<{ kind: string; identifier: string; is_primary?: boolean }>;
  icon: string | null;
  iconFallback: string | null;
};
type IconManifest = Record<string, { file: string; source: string; w: number; h: number }>;
let _iconManifest: IconManifest | null = null;
function loadIconManifest(): IconManifest {
  _iconManifest ??= readJson<IconManifest>(ICONS_MANIFEST) ?? {};
  return _iconManifest;
}
let _agentsMeta: Record<string, AgentMeta> | null = null;
export function loadAgentsMeta(): Record<string, AgentMeta> {
  if (_agentsMeta) return _agentsMeta;
  const out: Record<string, AgentMeta> = {};
  if (!existsSync(AGENTS_YAML)) {
    _agentsMeta = out;
    return out;
  }
  try {
    const list = parse(readFileSync(AGENTS_YAML, 'utf8')) as Array<{
      slug?: string;
      name?: string;
      vendor?: string;
      homepage?: string;
      license_id?: string;
      note?: string;
      sources?: Array<{ kind?: string; identifier?: string; is_primary?: boolean }>;
    }>;
    for (const a of list ?? []) {
      if (!a?.slug) continue;
      const gh = a.sources?.find((s) => s.kind === 'github' && s.identifier);
      const owner = gh?.identifier?.split('/')[0];
      let hostname: string | null = null;
      try {
        hostname = a.homepage ? new URL(a.homepage).hostname : null;
      } catch {
        hostname = null;
      }
      const cached = loadIconManifest()[a.slug];
      const cachedOk = cached ? existsSync(join(ICONS_DIR, cached.file)) : false;
      const remote = owner
        ? `https://github.com/${owner}.png?size=96`
        : hostname
          ? `https://icons.duckduckgo.com/ip3/${hostname}.ico`
          : null;
      const icon = cachedOk ? `/icons/${cached!.file}` : remote;
      const iconFallback =
        !cachedOk && !owner && hostname
          ? `https://www.google.com/s2/favicons?domain=${hostname}&sz=64`
          : null;
      out[a.slug] = {
        name: a.name ?? a.slug,
        vendor: a.vendor ?? null,
        homepage: a.homepage ?? null,
        license: a.license_id && a.license_id !== 'unknown' ? a.license_id : null,
        note: a.note ?? null,
        sources: (a.sources ?? [])
          .filter((x) => x.kind && x.identifier)
          .map((x) => ({ kind: x.kind!, identifier: x.identifier!, is_primary: x.is_primary })),
        icon,
        iconFallback,
      };
    }
  } catch {
  }
  _agentsMeta = out;
  return out;
}
export { fmt, fmtPct, fmtSigned } from './shared';
export type AgentEvent = {
  slug: string;
  name: string;
  kind: 'release' | 'version' | 'listed' | 'rank_jump' | 'newcomer' | 'license_change' | 'archived';
  date: string;
  title: string;
  detail?: string;
  from?: number;
  to?: number;
};
export function loadEvents(): AgentEvent[] {
  if (!existsSync(EVENTS_DIR)) return [];
  const out: AgentEvent[] = [];
  for (const f of readdirSync(EVENTS_DIR).filter((x) => x.endsWith('.jsonl')).sort().reverse()) {
    try {
      for (const line of readFileSync(join(EVENTS_DIR, f), 'utf8').split('\n')) {
        if (line.trim()) out.push(JSON.parse(line) as AgentEvent);
      }
    } catch {
    }
  }
  return out;
}
export type SecurityInfo = {
  package: string;
  ecosystem: string;
  advisories: number;
  malicious: number;
  latest: string | null;
  url: string;
};
export function loadSecurity(): { date: string; subjects: Record<string, SecurityInfo> } | null {
  const f = latestFile(SECURITY_DIR);
  return f ? readJson(join(SECURITY_DIR, f)) : null;
}
