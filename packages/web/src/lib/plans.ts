import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const PLANS_FILE = join(ROOT, 'data', 'plans.yml');
export type FreeTier = 'yes' | 'limited' | 'no' | 'unknown';
export type SelfHost = 'yes' | 'partial' | 'no' | 'unknown';
export type Confidence = 'verified' | 'candidate';
export type PlanInfo = {
  slug: string;
  free: FreeTier;
  price_monthly: number | null;
  price_note: string | null;
  self_host: SelfHost;
  source_url: string | null;
  checked_at: string | null;
  confidence: Confidence;
  derived: boolean;
};
type RawPlan = Partial<PlanInfo> & { slug: string };
let cache: Map<string, PlanInfo> | null = null;
function normalize(raw: RawPlan): PlanInfo {
  return {
    slug: raw.slug,
    free: (raw.free as FreeTier) ?? 'unknown',
    price_monthly: typeof raw.price_monthly === 'number' ? raw.price_monthly : null,
    price_note: raw.price_note ?? null,
    self_host: (raw.self_host as SelfHost) ?? 'unknown',
    source_url: raw.source_url ?? null,
    checked_at: raw.checked_at ?? null,
    confidence: raw.confidence === 'verified' ? 'verified' : 'candidate',
    derived: false,
  };
}
export function loadPlans(): Map<string, PlanInfo> {
  if (cache) return cache;
  cache = new Map();
  try {
    const list = (parse(readFileSync(PLANS_FILE, 'utf8')) ?? []) as RawPlan[];
    for (const raw of list) {
      if (raw?.slug) cache.set(raw.slug, normalize(raw));
    }
  } catch {
  }
  return cache;
}
export function derivedPlan(
  slug: string,
  license: string | null | undefined,
  homepage: string | null | undefined,
): PlanInfo {
  const open = !!license && !/proprietary|unknown/i.test(license);
  return {
    slug,
    free: open ? 'yes' : 'unknown',
    price_monthly: open ? 0 : null,
    price_note: null,
    self_host: open ? 'yes' : 'unknown',
    source_url: homepage ?? null,
    checked_at: null,
    confidence: open ? 'verified' : 'candidate',
    derived: true,
  };
}
export function planFor(
  slug: string,
  license: string | null | undefined,
  homepage: string | null | undefined,
): PlanInfo {
  return loadPlans().get(slug) ?? derivedPlan(slug, license, homepage);
}
