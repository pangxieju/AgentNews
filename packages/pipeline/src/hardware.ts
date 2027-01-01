import { errMsg, fetchJson, finite, mapLimit, retry, writeDated } from './lib.js';

const VAST_ENDPOINT = 'https://console.vast.ai/api/v0/bundles/', RUNPOD_ENDPOINT = 'https://api.runpod.io/graphql';
const UA = 'AgentNewsBot/1.0 (+https://agentnews-c5h.pages.dev; hardware prices)', TIMEOUT_MS = 60_000;
export type HardwareCategory = 'datacenter' | 'workstation' | 'consumer';
export type HardwareModelSpec = { id: string; name: string; vendor: string; category: HardwareCategory; memoryGb: number | null; memoryType: string | null; memoryBandwidthGbs: number | null; tdpW: number | null; releaseYear: number | null; vastNames: string[]; runpodIds: string[] };
type SpecTuple = [string, string, string, HardwareCategory, number | null, string | null, number | null, number | null, number | null, string[], string[]];
const SPECS: SpecTuple[] = [
  ['b300', 'B300', 'NVIDIA', 'datacenter', 288, 'HBM3e', 8000, 1400, 2025, ['B300'], ['NVIDIA B300 SXM6 AC', 'NVIDIA B300 SXM6 PC']],
  ['b200', 'B200', 'NVIDIA', 'datacenter', 180, 'HBM3e', 8000, 1000, 2024, ['B200'], ['NVIDIA B200']],
  ['h200', 'H200 SXM', 'NVIDIA', 'datacenter', 141, 'HBM3e', 4800, 700, 2024, ['H200'], ['NVIDIA H200']],
  ['h100-sxm', 'H100 SXM', 'NVIDIA', 'datacenter', 80, 'HBM3', 3350, 700, 2022, ['H100 SXM'], ['NVIDIA H100 80GB HBM3']],
  ['h100-pcie', 'H100 PCIe', 'NVIDIA', 'datacenter', 80, 'HBM2e', 2000, 350, 2022, ['H100 PCIE'], ['NVIDIA H100 PCIe']],
  ['a100-sxm', 'A100 SXM', 'NVIDIA', 'datacenter', 80, 'HBM2e', 2000, 400, 2020, ['A100 SXM4'], ['NVIDIA A100-SXM4-80GB']],
  ['a100-pcie', 'A100 PCIe', 'NVIDIA', 'datacenter', 80, 'HBM2e', 1935, 250, 2020, ['A100 PCIE'], ['NVIDIA A100 80GB PCIe']],
  ['mi350x', 'MI350X', 'AMD', 'datacenter', 288, 'HBM3e', 8000, 1000, 2025, [], ['AMD Instinct MI350 OAM']],
  ['mi300x', 'MI300X', 'AMD', 'datacenter', 192, 'HBM3', 5300, 750, 2023, [], ['AMD Instinct MI300X OAM']],
  ['l40s', 'L40S', 'NVIDIA', 'workstation', 48, 'GDDR6', 864, 350, 2023, ['L40S'], ['NVIDIA L40S']],
  ['l40', 'L40', 'NVIDIA', 'workstation', 48, 'GDDR6', 864, 300, 2022, ['L40'], ['NVIDIA L40']],
  ['rtx-pro-6000', 'RTX PRO 6000', 'NVIDIA', 'workstation', 96, 'GDDR7', 1792, 600, 2025, ['RTX PRO 6000 WS'], ['NVIDIA RTX PRO 6000 Blackwell Workstation Edition', 'NVIDIA RTX PRO 6000 Blackwell Server Edition']],
  ['rtx-6000-ada', 'RTX 6000 Ada', 'NVIDIA', 'workstation', 48, 'GDDR6', 960, 300, 2022, ['RTX 6000Ada'], ['NVIDIA RTX 6000 Ada Generation']],
  ['a40', 'A40', 'NVIDIA', 'workstation', 48, 'GDDR6', 696, 300, 2021, ['A40'], ['NVIDIA A40']],
  ['rtx-5090', 'RTX 5090', 'NVIDIA', 'consumer', 32, 'GDDR7', 1792, 575, 2025, ['RTX 5090'], ['NVIDIA GeForce RTX 5090']],
  ['rtx-5080', 'RTX 5080', 'NVIDIA', 'consumer', 16, 'GDDR7', 960, 360, 2025, ['RTX 5080'], ['NVIDIA GeForce RTX 5080']],
  ['rtx-4090', 'RTX 4090', 'NVIDIA', 'consumer', 24, 'GDDR6X', 1008, 450, 2022, ['RTX 4090'], ['NVIDIA GeForce RTX 4090']],
];
export const HARDWARE_MODELS: HardwareModelSpec[] = SPECS.map(([id, name, vendor, category, memoryGb, memoryType, memoryBandwidthGbs, tdpW, releaseYear, vastNames, runpodIds]) => ({ id, name, vendor, category, memoryGb, memoryType, memoryBandwidthGbs, tdpW, releaseYear, vastNames, runpodIds }));
export type VastOffer = { gpu_name?: string; num_gpus?: number; dph_total?: number; min_bid?: number | null; reliability?: number; verification?: string; rented?: boolean; cpu_ram?: number; disk_space?: number; disk_bw?: number; cpu_cores?: number; inet_down?: number; inet_up?: number };
export type HardwareQuote = { median: number; min: number; p25: number; p75: number; max: number; count: number; spotMedian: number | null; spotCount: number };
export type HardwareHost = { ramGb: number | null; diskGb: number | null; diskBwMbs: number | null; cpuCores: number | null; netDownMbps: number | null; netUpMbps: number | null };
export type HardwareModelSnapshot = { id: string; name: string; vendor: string; category: HardwareCategory; memoryGb: number | null; memoryType: string | null; memoryBandwidthGbs: number | null; tdpW: number | null; releaseYear: number | null; quote: HardwareQuote | null; runpod: number | null; host: HardwareHost | null };
export type HardwareCloud = { ramGbPerGpu: number | null; diskGbPerGpu: number | null; diskBwMbs: number | null; netDownMbps: number | null };
export type HardwareSnapshot = { generated_at: string; source: { name: string; url: string; note: string }; cloud: HardwareCloud; models: HardwareModelSnapshot[] };
const round = (n: number, digits = 4): number => Math.round(n * 10 ** digits) / 10 ** digits;
export function quantile(sorted: number[], q: number): number | null {
  if (!sorted.length) return null;
  if (q <= 0) return sorted[0]!;
  if (q >= 1) return sorted[sorted.length - 1]!;
  const pos = (sorted.length - 1) * q, lo = Math.floor(pos), hi = Math.ceil(pos);
  return lo === hi ? sorted[lo]! : sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}
const usableOffers = (offers: VastOffer[]): VastOffer[] => offers.filter((o) => finite(o.dph_total) != null && o.dph_total! > 0 && finite(o.num_gpus) != null && o.num_gpus! > 0 && o.rented !== true && (o.verification == null || o.verification === 'verified') && (o.reliability == null || o.reliability >= 0.9));
export function summarizeVastOffers(offers: VastOffer[]): HardwareQuote | null {
  const usable = usableOffers(offers), perGpu = usable.map((o) => o.dph_total! / o.num_gpus!).sort((a, b) => a - b);
  if (!perGpu.length) return null;
  const spot = usable.filter((o) => finite(o.min_bid) != null && o.min_bid! > 0).map((o) => o.min_bid! / o.num_gpus!).sort((a, b) => a - b);
  const [median, p25, p75] = [quantile(perGpu, 0.5), quantile(perGpu, 0.25), quantile(perGpu, 0.75)];
  if (median == null || p25 == null || p75 == null) return null;
  const spotMedian = quantile(spot, 0.5);
  return { median: round(median), min: round(perGpu[0]!), p25: round(p25), p75: round(p75), max: round(perGpu[perGpu.length - 1]!), count: perGpu.length, spotMedian: spotMedian == null ? null : round(spotMedian), spotCount: spot.length };
}
export function summarizeVastHost(offers: VastOffer[]): HardwareHost | null {
  const usable = usableOffers(offers); if (!usable.length) return null;
  const perGpu = (pick: (o: VastOffer) => number | undefined, scale = 1): number[] => usable.map((o) => { const v = pick(o); return finite(v) != null && v! > 0 ? v! / scale / o.num_gpus! : null; }).filter((v): v is number => v != null);
  const plain = (pick: (o: VastOffer) => number | undefined): number[] => usable.map(pick).filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const median = (values: number[], digits = 1): number | null => { const m = quantile([...values].sort((a, b) => a - b), 0.5); return m == null ? null : round(m, digits); };
  return { ramGb: median(perGpu((o) => o.cpu_ram, 1024)), diskGb: median(perGpu((o) => o.disk_space)), diskBwMbs: median(plain((o) => o.disk_bw), 0), cpuCores: median(perGpu((o) => o.cpu_cores)), netDownMbps: median(plain((o) => o.inet_down), 0), netUpMbps: median(plain((o) => o.inet_up), 0) };
}
function summarizeCloud(models: HardwareModelSnapshot[]): HardwareCloud {
  const pick = (get: (h: HardwareHost) => number | null): number | null => { const vals = models.filter((m) => m.quote != null && m.host != null).map((m) => get(m.host!)).filter((v): v is number => v != null).sort((a, b) => a - b), m = quantile(vals, 0.5); return m == null ? null : round(m, 1); };
  return { ramGbPerGpu: pick((h) => h.ramGb), diskGbPerGpu: pick((h) => h.diskGb), diskBwMbs: pick((h) => h.diskBwMbs), netDownMbps: pick((h) => h.netDownMbps) };
}
export function summarizeHardwareModel(spec: HardwareModelSpec, offers: VastOffer[], runpodPrices: Map<string, number>): HardwareModelSnapshot {
  const runpodCandidates = spec.runpodIds.map((id) => runpodPrices.get(id)).filter((p): p is number => finite(p) != null && p! > 0);
  return { id: spec.id, name: spec.name, vendor: spec.vendor, category: spec.category, memoryGb: spec.memoryGb, memoryType: spec.memoryType, memoryBandwidthGbs: spec.memoryBandwidthGbs, tdpW: spec.tdpW, releaseYear: spec.releaseYear, quote: summarizeVastOffers(offers), runpod: runpodCandidates.length ? round(Math.min(...runpodCandidates)) : null, host: summarizeVastHost(offers) };
}
export function buildHardwareSnapshotFrom(date: string, offersByModel: Map<string, VastOffer[]>, runpodPrices: Map<string, number>): HardwareSnapshot {
  const models = HARDWARE_MODELS.map((spec) => summarizeHardwareModel(spec, offersByModel.get(spec.id) ?? [], runpodPrices));
  return { generated_at: date, source: { name: 'Vast.ai · RunPod', url: 'https://vast.ai/', note: 'Median ask price of verified Vast.ai on-demand GPU offers, normalized per GPU-hour. RunPod is the lowest on-demand list price. USD, excludes taxes, storage and egress; not a retail purchase price.' }, cloud: summarizeCloud(models), models };
}
async function fetchRunpodPrices(): Promise<Map<string, number>> {
  const json = await fetchJson<{ data?: { gpuTypes?: Array<{ id?: string; lowestPrice?: { uninterruptablePrice?: number | null } | null }> } }>(RUNPOD_ENDPOINT, {
    method: 'POST', headers: { 'content-type': 'application/json', 'User-Agent': UA, Accept: 'application/json' },
    body: JSON.stringify({ query: '{ gpuTypes { id lowestPrice { uninterruptablePrice } } }' }), timeoutMs: TIMEOUT_MS, label: 'hardware', errorUrl: true,
  });
  const map = new Map<string, number>();
  for (const g of json.data?.gpuTypes ?? []) { const p = g.lowestPrice?.uninterruptablePrice; if (typeof g.id === 'string' && finite(p) != null && p! > 0) map.set(g.id, p!); }
  return map;
}
export async function buildHardwareSnapshot(date: string): Promise<HardwareSnapshot> {
  let runpod = new Map<string, number>();
  try { runpod = await fetchRunpodPrices(); } catch (e) { console.warn(`[hardware] RunPod 跳过：${errMsg(e)}`); }
  const entries = await mapLimit(HARDWARE_MODELS, 4, async (spec) => {
    const q = (name: string) => encodeURIComponent(JSON.stringify({ limit: 200, gpu_name: { eq: name } }));
    const lists = await Promise.all(spec.vastNames.map((name) => retry(() => fetchJson<{ offers?: VastOffer[] }>(`${VAST_ENDPOINT}?q=${q(name)}`, { headers: { 'User-Agent': UA, Accept: 'application/json' }, timeoutMs: TIMEOUT_MS, label: 'hardware', errorUrl: true }).then((json) => json.offers ?? []), 3, 1500)));
    return [spec.id, lists.flat()] as const;
  });
  const snapshot = buildHardwareSnapshotFrom(date, new Map(entries), runpod);
  if (snapshot.models.filter((m) => m.quote != null).length === 0) throw new Error('hardware: no usable Vast.ai quotes');
  return snapshot;
}
export async function writeHardwareSnapshot(dir: string, date: string): Promise<{ path: string; snapshot: HardwareSnapshot }> { const snapshot = await buildHardwareSnapshot(date), path = await writeDated(dir, date, snapshot); return { path, snapshot }; }
