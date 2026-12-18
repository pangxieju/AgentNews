import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * 每日 AI 硬件行情：从 Vast.ai 公开 marketplace API 抓取 GPU 租赁报价，
 * 归一化为「每 GPU·小时」中位数；RunPod 公开 GraphQL 提供最低按需价作为参照。
 *
 * 主指标只使用 Vast.ai 可核验的按需报价（verification=verified、reliability>=0.9、
 * 未租出），避免把整机价格或异常低价混入单卡价格。数据只反映云租赁挂牌价，
 * 不是硬件零售价，也不构成购买建议。
 */

const VAST_ENDPOINT = 'https://console.vast.ai/api/v0/bundles/';
const RUNPOD_ENDPOINT = 'https://api.runpod.io/graphql';
const UA = 'AgentNewsBot/1.0 (+https://agentnews-c5h.pages.dev; hardware prices)';
const TIMEOUT_MS = 60_000;

export type HardwareCategory = 'datacenter' | 'workstation' | 'consumer';
export type HardwareModelSpec = {
  id: string;
  name: string;
  vendor: string;
  category: HardwareCategory;
  memoryGb: number | null;
  memoryType: string | null;
  memoryBandwidthGbs: number | null;
  tdpW: number | null;
  releaseYear: number | null;
  vastNames: string[];
  runpodIds: string[];
};

/** 跟踪列表：按算力定位选取主流 AI 加速卡。id 会写进历史快照，不要随意改名。 */
export const HARDWARE_MODELS: HardwareModelSpec[] = [
  {
    id: 'b300',
    name: 'B300',
    vendor: 'NVIDIA',
    category: 'datacenter',
    memoryGb: 288,
    memoryType: 'HBM3e',
    memoryBandwidthGbs: 8000,
    tdpW: 1400,
    releaseYear: 2025,
    vastNames: ['B300'],
    runpodIds: ['NVIDIA B300 SXM6 AC', 'NVIDIA B300 SXM6 PC'],
  },
  {
    id: 'b200',
    name: 'B200',
    vendor: 'NVIDIA',
    category: 'datacenter',
    memoryGb: 180,
    memoryType: 'HBM3e',
    memoryBandwidthGbs: 8000,
    tdpW: 1000,
    releaseYear: 2024,
    vastNames: ['B200'],
    runpodIds: ['NVIDIA B200'],
  },
  {
    id: 'h200',
    name: 'H200 SXM',
    vendor: 'NVIDIA',
    category: 'datacenter',
    memoryGb: 141,
    memoryType: 'HBM3e',
    memoryBandwidthGbs: 4800,
    tdpW: 700,
    releaseYear: 2024,
    vastNames: ['H200'],
    runpodIds: ['NVIDIA H200'],
  },
  {
    id: 'h100-sxm',
    name: 'H100 SXM',
    vendor: 'NVIDIA',
    category: 'datacenter',
    memoryGb: 80,
    memoryType: 'HBM3',
    memoryBandwidthGbs: 3350,
    tdpW: 700,
    releaseYear: 2022,
    vastNames: ['H100 SXM'],
    runpodIds: ['NVIDIA H100 80GB HBM3'],
  },
  {
    id: 'h100-pcie',
    name: 'H100 PCIe',
    vendor: 'NVIDIA',
    category: 'datacenter',
    memoryGb: 80,
    memoryType: 'HBM2e',
    memoryBandwidthGbs: 2000,
    tdpW: 350,
    releaseYear: 2022,
    vastNames: ['H100 PCIE'],
    runpodIds: ['NVIDIA H100 PCIe'],
  },
  {
    id: 'a100-sxm',
    name: 'A100 SXM',
    vendor: 'NVIDIA',
    category: 'datacenter',
    memoryGb: 80,
    memoryType: 'HBM2e',
    memoryBandwidthGbs: 2000,
    tdpW: 400,
    releaseYear: 2020,
    vastNames: ['A100 SXM4'],
    runpodIds: ['NVIDIA A100-SXM4-80GB'],
  },
  {
    id: 'a100-pcie',
    name: 'A100 PCIe',
    vendor: 'NVIDIA',
    category: 'datacenter',
    memoryGb: 80,
    memoryType: 'HBM2e',
    memoryBandwidthGbs: 1935,
    tdpW: 250,
    releaseYear: 2020,
    vastNames: ['A100 PCIE'],
    runpodIds: ['NVIDIA A100 80GB PCIe'],
  },
  {
    id: 'mi350x',
    name: 'MI350X',
    vendor: 'AMD',
    category: 'datacenter',
    memoryGb: 288,
    memoryType: 'HBM3e',
    memoryBandwidthGbs: 8000,
    tdpW: 1000,
    releaseYear: 2025,
    vastNames: [],
    runpodIds: ['AMD Instinct MI350 OAM'],
  },
  {
    id: 'mi300x',
    name: 'MI300X',
    vendor: 'AMD',
    category: 'datacenter',
    memoryGb: 192,
    memoryType: 'HBM3',
    memoryBandwidthGbs: 5300,
    tdpW: 750,
    releaseYear: 2023,
    vastNames: [],
    runpodIds: ['AMD Instinct MI300X OAM'],
  },
  {
    id: 'l40s',
    name: 'L40S',
    vendor: 'NVIDIA',
    category: 'workstation',
    memoryGb: 48,
    memoryType: 'GDDR6',
    memoryBandwidthGbs: 864,
    tdpW: 350,
    releaseYear: 2023,
    vastNames: ['L40S'],
    runpodIds: ['NVIDIA L40S'],
  },
  {
    id: 'l40',
    name: 'L40',
    vendor: 'NVIDIA',
    category: 'workstation',
    memoryGb: 48,
    memoryType: 'GDDR6',
    memoryBandwidthGbs: 864,
    tdpW: 300,
    releaseYear: 2022,
    vastNames: ['L40'],
    runpodIds: ['NVIDIA L40'],
  },
  {
    id: 'rtx-pro-6000',
    name: 'RTX PRO 6000',
    vendor: 'NVIDIA',
    category: 'workstation',
    memoryGb: 96,
    memoryType: 'GDDR7',
    memoryBandwidthGbs: 1792,
    tdpW: 600,
    releaseYear: 2025,
    vastNames: ['RTX PRO 6000 WS'],
    runpodIds: [
      'NVIDIA RTX PRO 6000 Blackwell Workstation Edition',
      'NVIDIA RTX PRO 6000 Blackwell Server Edition',
    ],
  },
  {
    id: 'rtx-6000-ada',
    name: 'RTX 6000 Ada',
    vendor: 'NVIDIA',
    category: 'workstation',
    memoryGb: 48,
    memoryType: 'GDDR6',
    memoryBandwidthGbs: 960,
    tdpW: 300,
    releaseYear: 2022,
    vastNames: ['RTX 6000Ada'],
    runpodIds: ['NVIDIA RTX 6000 Ada Generation'],
  },
  {
    id: 'a40',
    name: 'A40',
    vendor: 'NVIDIA',
    category: 'workstation',
    memoryGb: 48,
    memoryType: 'GDDR6',
    memoryBandwidthGbs: 696,
    tdpW: 300,
    releaseYear: 2021,
    vastNames: ['A40'],
    runpodIds: ['NVIDIA A40'],
  },
  {
    id: 'rtx-5090',
    name: 'RTX 5090',
    vendor: 'NVIDIA',
    category: 'consumer',
    memoryGb: 32,
    memoryType: 'GDDR7',
    memoryBandwidthGbs: 1792,
    tdpW: 575,
    releaseYear: 2025,
    vastNames: ['RTX 5090'],
    runpodIds: ['NVIDIA GeForce RTX 5090'],
  },
  {
    id: 'rtx-5080',
    name: 'RTX 5080',
    vendor: 'NVIDIA',
    category: 'consumer',
    memoryGb: 16,
    memoryType: 'GDDR7',
    memoryBandwidthGbs: 960,
    tdpW: 360,
    releaseYear: 2025,
    vastNames: ['RTX 5080'],
    runpodIds: ['NVIDIA GeForce RTX 5080'],
  },
  {
    id: 'rtx-4090',
    name: 'RTX 4090',
    vendor: 'NVIDIA',
    category: 'consumer',
    memoryGb: 24,
    memoryType: 'GDDR6X',
    memoryBandwidthGbs: 1008,
    tdpW: 450,
    releaseYear: 2022,
    vastNames: ['RTX 4090'],
    runpodIds: ['NVIDIA GeForce RTX 4090'],
  },
];

export type VastOffer = {
  gpu_name?: string;
  num_gpus?: number;
  dph_total?: number;
  min_bid?: number | null;
  reliability?: number;
  verification?: string;
  rented?: boolean;
  cpu_ram?: number;
  disk_space?: number;
  disk_bw?: number;
  cpu_cores?: number;
  inet_down?: number;
  inet_up?: number;
};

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

export type HardwareModelSnapshot = {
  id: string;
  name: string;
  vendor: string;
  category: HardwareCategory;
  memoryGb: number | null;
  memoryType: string | null;
  memoryBandwidthGbs: number | null;
  tdpW: number | null;
  releaseYear: number | null;
  quote: HardwareQuote | null;
  runpod: number | null;
  host: HardwareHost | null;
};

export type HardwareCloud = {
  ramGbPerGpu: number | null;
  diskGbPerGpu: number | null;
  diskBwMbs: number | null;
  netDownMbps: number | null;
};

export type HardwareSnapshot = {
  generated_at: string;
  source: {
    name: string;
    url: string;
    note: string;
  };
  cloud: HardwareCloud;
  models: HardwareModelSnapshot[];
};

const round = (n: number, digits = 4): number => {
  const f = 10 ** digits;
  return Math.round(n * f) / f;
};

/** 线性插值分位数；输入必须升序。 */
export function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  if (q <= 0) return sorted[0]!;
  if (q >= 1) return sorted[sorted.length - 1]!;
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo]!;
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

function usableOffers(offers: VastOffer[]): VastOffer[] {
  return offers.filter(
    (o) =>
      typeof o.dph_total === 'number' &&
      Number.isFinite(o.dph_total) &&
      o.dph_total > 0 &&
      typeof o.num_gpus === 'number' &&
      Number.isFinite(o.num_gpus) &&
      o.num_gpus > 0 &&
      o.rented !== true &&
      (o.verification == null || o.verification === 'verified') &&
      (o.reliability == null || o.reliability >= 0.9),
  );
}

export function summarizeVastOffers(offers: VastOffer[]): HardwareQuote | null {
  const usable = usableOffers(offers);
  const perGpu = usable
    .map((o) => o.dph_total! / o.num_gpus!)
    .sort((a, b) => a - b);
  if (!perGpu.length) return null;
  const spot = usable
    .filter((o) => typeof o.min_bid === 'number' && Number.isFinite(o.min_bid) && o.min_bid > 0)
    .map((o) => o.min_bid! / o.num_gpus!)
    .sort((a, b) => a - b);
  const median = quantile(perGpu, 0.5);
  const p25 = quantile(perGpu, 0.25);
  const p75 = quantile(perGpu, 0.75);
  if (median == null || p25 == null || p75 == null) return null;
  const spotMedian = quantile(spot, 0.5);
  return {
    median: round(median),
    min: round(perGpu[0]!),
    p25: round(p25),
    p75: round(p75),
    max: round(perGpu[perGpu.length - 1]!),
    count: perGpu.length,
    spotMedian: spotMedian == null ? null : round(spotMedian),
    spotCount: spot.length,
  };
}

export function summarizeVastHost(offers: VastOffer[]): HardwareHost | null {
  const usable = usableOffers(offers);
  if (!usable.length) return null;
  const perGpu = (pick: (o: VastOffer) => number | undefined, scale = 1): number[] =>
    usable
      .map((o) => {
        const v = pick(o);
        return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v / scale / o.num_gpus! : null;
      })
      .filter((v): v is number => v != null);
  const plain = (pick: (o: VastOffer) => number | undefined): number[] =>
    usable
      .map((o) => pick(o))
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const median = (values: number[], digits = 1): number | null => {
    const m = quantile([...values].sort((a, b) => a - b), 0.5);
    return m == null ? null : round(m, digits);
  };
  return {
    ramGb: median(perGpu((o) => o.cpu_ram, 1024)),
    diskGb: median(perGpu((o) => o.disk_space)),
    diskBwMbs: median(plain((o) => o.disk_bw), 0),
    cpuCores: median(perGpu((o) => o.cpu_cores)),
    netDownMbps: median(plain((o) => o.inet_down), 0),
    netUpMbps: median(plain((o) => o.inet_up), 0),
  };
}

function summarizeCloud(models: HardwareModelSnapshot[]): HardwareCloud {
  const pick = (get: (h: HardwareHost) => number | null): number | null => {
    const vals = models
      .filter((m) => m.quote != null && m.host != null)
      .map((m) => get(m.host!))
      .filter((v): v is number => v != null)
      .sort((a, b) => a - b);
    const m = quantile(vals, 0.5);
    return m == null ? null : round(m, 1);
  };
  return {
    ramGbPerGpu: pick((h) => h.ramGb),
    diskGbPerGpu: pick((h) => h.diskGb),
    diskBwMbs: pick((h) => h.diskBwMbs),
    netDownMbps: pick((h) => h.netDownMbps),
  };
}

export function summarizeHardwareModel(
  spec: HardwareModelSpec,
  offers: VastOffer[],
  runpodPrices: Map<string, number>,
): HardwareModelSnapshot {
  const runpodCandidates = spec.runpodIds
    .map((id) => runpodPrices.get(id))
    .filter((p): p is number => typeof p === 'number' && Number.isFinite(p) && p > 0);
  const runpod = runpodCandidates.length ? round(Math.min(...runpodCandidates)) : null;
  return {
    id: spec.id,
    name: spec.name,
    vendor: spec.vendor,
    category: spec.category,
    memoryGb: spec.memoryGb,
    memoryType: spec.memoryType,
    memoryBandwidthGbs: spec.memoryBandwidthGbs,
    tdpW: spec.tdpW,
    releaseYear: spec.releaseYear,
    quote: summarizeVastOffers(offers),
    runpod,
    host: summarizeVastHost(offers),
  };
}

export function buildHardwareSnapshotFrom(
  date: string,
  offersByModel: Map<string, VastOffer[]>,
  runpodPrices: Map<string, number>,
): HardwareSnapshot {
  const models = HARDWARE_MODELS.map((spec) =>
    summarizeHardwareModel(spec, offersByModel.get(spec.id) ?? [], runpodPrices),
  );
  return {
    generated_at: date,
    source: {
      name: 'Vast.ai · RunPod',
      url: 'https://vast.ai/',
      note: 'Median ask price of verified Vast.ai on-demand GPU offers, normalized per GPU-hour. RunPod is the lowest on-demand list price. USD, excludes taxes, storage and egress; not a retail purchase price.',
    },
    cloud: summarizeCloud(models),
    models,
  };
}

async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'User-Agent': UA,
      Accept: 'application/json',
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`hardware: ${res.status} ${url}`);
  return (await res.json()) as T;
}

async function fetchVastOffers(gpuName: string): Promise<VastOffer[]> {
  const q = JSON.stringify({ limit: 200, gpu_name: { eq: gpuName } });
  const url = `${VAST_ENDPOINT}?q=${encodeURIComponent(q)}`;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const json = await fetchJson<{ offers?: VastOffer[] }>(url);
      return json.offers ?? [];
    } catch (e) {
      lastError = e;
      if (attempt < 2) await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastError instanceof Error ? lastError : new Error(`hardware: vast fetch failed for ${gpuName}`);
}

async function fetchRunpodPrices(): Promise<Map<string, number>> {
  const json = await fetchJson<{
    data?: {
      gpuTypes?: Array<{
        id?: string;
        lowestPrice?: { uninterruptablePrice?: number | null } | null;
      }>;
    };
  }>(RUNPOD_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      query: '{ gpuTypes { id lowestPrice { uninterruptablePrice } } }',
    }),
  });
  const map = new Map<string, number>();
  for (const g of json.data?.gpuTypes ?? []) {
    const p = g.lowestPrice?.uninterruptablePrice;
    if (typeof g.id === 'string' && typeof p === 'number' && Number.isFinite(p) && p > 0) {
      map.set(g.id, p);
    }
  }
  return map;
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next;
      next += 1;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

export async function buildHardwareSnapshot(date: string): Promise<HardwareSnapshot> {
  let runpod = new Map<string, number>();
  try {
    runpod = await fetchRunpodPrices();
  } catch (e) {
    console.warn(`[hardware] RunPod 跳过：${e instanceof Error ? e.message : e}`);
  }
  const entries = await mapLimit(HARDWARE_MODELS, 4, async (spec) => {
    const lists = await Promise.all(spec.vastNames.map((name) => fetchVastOffers(name)));
    return [spec.id, lists.flat()] as const;
  });
  const offersByModel = new Map<string, VastOffer[]>(entries);
  const snapshot = buildHardwareSnapshotFrom(date, offersByModel, runpod);
  const quoted = snapshot.models.filter((m) => m.quote != null).length;
  if (quoted === 0) throw new Error('hardware: no usable Vast.ai quotes');
  return snapshot;
}

export async function writeHardwareSnapshot(
  dir: string,
  date: string,
): Promise<{ path: string; snapshot: HardwareSnapshot }> {
  const snapshot = await buildHardwareSnapshot(date);
  await mkdir(dir, { recursive: true });
  const path = join(dir, `${date}.json`);
  await writeFile(path, `${JSON.stringify(snapshot, null, 2)}\n`);
  return { path, snapshot };
}
