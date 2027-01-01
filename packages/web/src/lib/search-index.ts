export type SearchAgent = { s: string; n: string; v: string | null; f: string; b: string; sc: number | null; i: string | null; if: string | null };
export type SearchPage = { h: string; l: string; k: string; a?: string };
export type SearchIndex = { agents: SearchAgent[]; pages: SearchPage[] };
const EMPTY: SearchIndex = { agents: [], pages: [] };
const RECENT_KEY = 'an-recent', RECENT_MAX = 8;
const indexCache = new Map<string, SearchIndex>(), indexPending = new Map<string, Promise<SearchIndex>>();
const indexUrl = (lang: string): string => (lang === 'zh' ? '/zh/an-index.json' : '/an-index.json');
const normalize = (parsed: Partial<SearchIndex>): SearchIndex => ({ agents: Array.isArray(parsed.agents) ? parsed.agents : [], pages: Array.isArray(parsed.pages) ? parsed.pages : [] });
/** 同步读取已缓存的索引（或旧的页内 #an-index，兼容旧缓存 HTML） */
export function readSearchIndex(lang = 'en'): SearchIndex {
  const cached = indexCache.get(lang);
  if (cached) return cached;
  if (typeof document === 'undefined') return EMPTY;
  const el = document.getElementById('an-index');
  if (!el?.textContent) return EMPTY;
  try {
    const idx = normalize(JSON.parse(el.textContent) as Partial<SearchIndex>);
    indexCache.set(lang, idx);
    return idx;
  } catch { return EMPTY; }
}
/** 懒加载搜索索引（静态 JSON，跨页面缓存；不再内联进每个页面 HTML） */
export function loadSearchIndex(lang = 'en'): Promise<SearchIndex> {
  const cached = indexCache.get(lang);
  if (cached) return Promise.resolve(cached);
  const pending = indexPending.get(lang);
  if (pending) return pending;
  if (typeof fetch !== 'function') return Promise.resolve(EMPTY);
  const p = fetch(indexUrl(lang), { credentials: 'same-origin' })
    .then((r) => (r.ok ? (r.json() as Promise<Partial<SearchIndex>>) : Promise.reject(new Error(String(r.status)))))
    .then((raw) => { const idx = normalize(raw); indexCache.set(lang, idx); return idx; })
    .catch(() => EMPTY)
    .finally(() => { indexPending.delete(lang); });
  indexPending.set(lang, p);
  return p;
}
/** 空闲预取，不阻塞首屏 */
export const preloadSearchIndex = (lang = 'en'): void => { if (!indexCache.has(lang)) void loadSearchIndex(lang); };
export function readRecent(): string[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const arr = JSON.parse(localStorage.getItem(RECENT_KEY) ?? 'null') as unknown;
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
  } catch { return []; }
}
export function rememberVisit(href: string): void {
  if (!href || typeof localStorage === 'undefined') return;
  try { localStorage.setItem(RECENT_KEY, JSON.stringify([href, ...readRecent().filter((h) => h !== href)].slice(0, RECENT_MAX))); } catch {}
}
