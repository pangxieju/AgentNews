export type SearchAgent = {
  s: string;
  n: string;
  v: string | null;
  f: string;
  b: string;
  sc: number | null;
  i: string | null;
  if: string | null;
};
export type SearchPage = {
  h: string;
  l: string;
  k: string;
  a?: string;
};
export type SearchIndex = {
  agents: SearchAgent[];
  pages: SearchPage[];
};
const EMPTY: SearchIndex = { agents: [], pages: [] };
const RECENT_KEY = 'an-recent';
const RECENT_MAX = 8;
export function readSearchIndex(): SearchIndex {
  if (typeof document === 'undefined') return EMPTY;
  const el = document.getElementById('an-index');
  if (!el?.textContent) return EMPTY;
  try {
    const parsed = JSON.parse(el.textContent) as Partial<SearchIndex>;
    return {
      agents: Array.isArray(parsed.agents) ? parsed.agents : [],
      pages: Array.isArray(parsed.pages) ? parsed.pages : [],
    };
  } catch {
    return EMPTY;
  }
}
export function readRecent(): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    const arr = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}
export function rememberVisit(href: string): void {
  if (!href || typeof localStorage === 'undefined') return;
  try {
    const next = [href, ...readRecent().filter((h) => h !== href)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {}
}
