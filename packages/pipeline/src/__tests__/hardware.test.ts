import { describe, expect, it } from 'vitest';
import {
  buildHardwareSnapshotFrom,
  HARDWARE_MODELS,
  quantile,
  summarizeVastHost,
  summarizeVastOffers,
} from '../hardware.js';

describe('hardware', () => {
  it('quantile 使用线性插值', () => {
    expect(quantile([], 0.5)).toBeNull();
    expect(quantile([1, 2, 3, 4], 0.5)).toBe(2.5);
    expect(quantile([1, 2, 3, 4], 0.25)).toBe(1.75);
    expect(quantile([5], 0.5)).toBe(5);
  });

  it('Vast 报价按 GPU 数归一化并过滤不可用/低可靠报价', () => {
    const quote = summarizeVastOffers([
      { dph_total: 6, num_gpus: 2, min_bid: 2, reliability: 0.99, verification: 'verified' },
      { dph_total: 4, num_gpus: 1, min_bid: 1.5, reliability: 0.98, verification: 'verified' },
      { dph_total: 8, num_gpus: 1, min_bid: 2.5, reliability: 0.95, verification: 'verified' },
      // 以下应被过滤
      { dph_total: 0.1, num_gpus: 1, reliability: 0.5, verification: 'verified' },
      { dph_total: 0.1, num_gpus: 1, rented: true, reliability: 0.99 },
      { dph_total: 0.1, num_gpus: 1, verification: 'deverified', reliability: 0.99 },
      { dph_total: 0, num_gpus: 1, reliability: 0.99 },
      { dph_total: 3, num_gpus: 0, reliability: 0.99 },
    ]);
    expect(quote).not.toBeNull();
    expect(quote!.count).toBe(3);
    // 归一化后：3, 4, 8 → 中位 4，min 3，max 8
    expect(quote!.median).toBe(4);
    expect(quote!.min).toBe(3);
    expect(quote!.max).toBe(8);
    // spot: 1, 1.5, 2.5 → 中位 1.5
    expect(quote!.spotMedian).toBe(1.5);
    expect(quote!.spotCount).toBe(3);
  });

  it('没有可用报价时返回 null', () => {
    expect(summarizeVastOffers([])).toBeNull();
    expect(summarizeVastOffers([{ dph_total: 1, num_gpus: 1, rented: true }])).toBeNull();
  });

  it('快照按模型映射 Vast 中位价与 RunPod 最低按需价', () => {
    const spec = HARDWARE_MODELS.find((m) => m.id === 'h100-sxm')!;
    const snapshot = buildHardwareSnapshotFrom(
      '2026-12-18',
      new Map([
        [
          spec.id,
          [
            { gpu_name: 'H100 SXM', dph_total: 2, num_gpus: 1, reliability: 0.99 },
            { gpu_name: 'H100 SXM', dph_total: 4, num_gpus: 1, reliability: 0.99 },
          ],
        ],
      ]),
      new Map([['NVIDIA H100 80GB HBM3', 2.69]]),
    );
    const h100 = snapshot.models.find((m) => m.id === 'h100-sxm')!;
    expect(h100.quote?.median).toBe(3);
    expect(h100.runpod).toBe(2.69);
    expect(snapshot.generated_at).toBe('2026-12-18');
    const b200 = snapshot.models.find((m) => m.id === 'b200')!;
    expect(b200.quote).toBeNull();
    expect(b200.runpod).toBeNull();
  });

  it('快照包含显存规格与云主机配置中位数', () => {
    const spec = HARDWARE_MODELS.find((m) => m.id === 'h100-sxm')!;
    const snapshot = buildHardwareSnapshotFrom(
      '2026-12-18',
      new Map([
        [
          spec.id,
          [
            { dph_total: 2, num_gpus: 1, reliability: 0.99, cpu_ram: 65536, disk_space: 200, disk_bw: 2000, cpu_cores: 32, inet_down: 1000, inet_up: 500 },
            { dph_total: 4, num_gpus: 2, reliability: 0.99, cpu_ram: 262144, disk_space: 1000, disk_bw: 4000, cpu_cores: 64, inet_down: 3000, inet_up: 1500 },
          ],
        ],
      ]),
      new Map(),
    );
    const h100 = snapshot.models.find((m) => m.id === 'h100-sxm')!;
    expect(h100.memoryType).toBe('HBM3');
    expect(h100.memoryBandwidthGbs).toBe(3350);
    expect(h100.tdpW).toBe(700);
    // 每 GPU：RAM 64GB / 128GB → 中位 96GB；磁盘 200GB / 500GB → 350GB
    expect(h100.host?.ramGb).toBe(96);
    expect(h100.host?.diskGb).toBe(350);
    expect(h100.host?.diskBwMbs).toBe(3000);
    expect(snapshot.cloud.ramGbPerGpu).toBe(96);
  });

  it('主机配置忽略不可用报价并返回 null', () => {
    expect(summarizeVastHost([])).toBeNull();
    expect(summarizeVastHost([{ dph_total: 1, num_gpus: 1, rented: true, cpu_ram: 65536 }])).toBeNull();
  });
});
