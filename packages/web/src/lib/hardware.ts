import {
  type Bilingual,
  type HardwareLaptopItem,
  type HardwareMemoryItem,
  type HardwareModelSnapshot,
  type HardwareSnapshot,
  type HardwareStorageItem,
  loadHardware,
  loadHardwareCatalog,
  loadHardwareHistory,
} from './data';

export type AcceleratorSpec = {
  id: string;
  name: string;
  vendor: string;
  category: string;
  memoryGb: number | null;
  memoryType: string | null;
  memoryBandwidthGbs: number | null;
  fp16Tflops: number | null;
  tdpW: number | null;
  releaseYear: number | null;
  note?: Bilingual;
};

export type HardwareItem =
  | { kind: 'accelerator'; spec: AcceleratorSpec; model: HardwareModelSnapshot | null }
  | { kind: 'laptop'; item: HardwareLaptopItem }
  | { kind: 'memory'; item: HardwareMemoryItem }
  | { kind: 'storage'; item: HardwareStorageItem };

export const HARDWARE_SECTION: Record<HardwareItem['kind'], string> = {
  accelerator: 'prices',
  laptop: 'laptops',
  memory: 'memory',
  storage: 'storage',
};

export function hardwareIds(): string[] {
  const models = loadHardware()?.models ?? [];
  const catalog = loadHardwareCatalog();
  const ids = [
    ...models.map((m) => m.id),
    ...(catalog?.accelerators ?? []).map((a) => a.id),
    ...(catalog?.laptops ?? []).map((l) => l.id),
    ...(catalog?.memory ?? []).map((m) => m.id),
    ...(catalog?.storage ?? []).map((s) => s.id),
  ];
  return [...new Set(ids)];
}

export function loadHardwareItem(id: string): HardwareItem | null {
  const catalog = loadHardwareCatalog();
  const model = (loadHardware()?.models ?? []).find((m) => m.id === id);
  if (model) {
    return {
      kind: 'accelerator',
      model,
      spec: {
        id: model.id,
        name: model.name,
        vendor: model.vendor,
        category: model.category,
        memoryGb: model.memoryGb,
        memoryType: model.memoryType ?? null,
        memoryBandwidthGbs: model.memoryBandwidthGbs ?? null,
        fp16Tflops: null,
        tdpW: model.tdpW ?? null,
        releaseYear: model.releaseYear ?? null,
      },
    };
  }
  const accel = catalog?.accelerators.find((a) => a.id === id);
  if (accel) {
    return {
      kind: 'accelerator',
      model: null,
      spec: {
        id: accel.id,
        name: accel.name,
        vendor: accel.vendor,
        category: accel.category,
        memoryGb: accel.memoryGb,
        memoryType: accel.memoryType,
        memoryBandwidthGbs: accel.memoryBandwidthGbs,
        fp16Tflops: accel.fp16Tflops,
        tdpW: accel.tdpW,
        releaseYear: accel.releaseYear,
        note: accel.note,
      },
    };
  }
  const laptop = catalog?.laptops.find((l) => l.id === id);
  if (laptop) return { kind: 'laptop', item: laptop };
  const memory = catalog?.memory.find((m) => m.id === id);
  if (memory) return { kind: 'memory', item: memory };
  const storage = catalog?.storage.find((s) => s.id === id);
  if (storage) return { kind: 'storage', item: storage };
  return null;
}

export type PricePoint = {
  date: string;
  median: number | null;
  spot: number | null;
  runpod: number | null;
  count: number | null;
};

export function priceHistoryFor(
  id: string,
  history: HardwareSnapshot[] = loadHardwareHistory(180),
): PricePoint[] {
  return history
    .map((s) => {
      const model = s.models.find((m) => m.id === id);
      return {
        date: s.generated_at,
        median: model?.quote?.median ?? null,
        spot: model?.quote?.spotMedian ?? null,
        runpod: model?.runpod ?? null,
        count: model?.quote?.count ?? null,
      };
    })
    .filter((p) => p.median != null || p.runpod != null);
}

export type Change = { abs: number; pct: number; from: number; to: number };

function shiftDate(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function priceIn(snapshot: HardwareSnapshot | null, id: string): number | null {
  return snapshot?.models.find((m) => m.id === id)?.quote?.median ?? null;
}

export function changeFor(
  id: string,
  days: number,
  history: HardwareSnapshot[] = loadHardwareHistory(180),
): Change | null {
  const latest = history[history.length - 1];
  if (!latest) return null;
  const to = priceIn(latest, id);
  const cutoff = shiftDate(latest.generated_at, days);
  let base: HardwareSnapshot | null = null;
  for (const s of history) if (s.generated_at <= cutoff) base = s;
  const from = priceIn(base, id);
  if (to == null || from == null || from <= 0) return null;
  return { abs: to - from, pct: (to - from) / from, from, to };
}

export function clampPct(pct: number | null | undefined): string {
  if (pct == null) return '—';
  const p = pct * 100;
  if (Math.abs(p) < 0.05) return '0.0%';
  return `${p > 0 ? '+' : ''}${p.toFixed(1)}%`;
}