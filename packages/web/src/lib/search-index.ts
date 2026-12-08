/**
 * 全站搜索索引（构建期写入 <script id="an-index">，客户端读取）。
 * 放在 body 里而不是 island props：多个 island 共用一份，避免重复序列化。
 */

export type SearchAgent = {
  /** slug */
  s: string;
  /** name */
  n: string;
  /** vendor */
  v: string | null;
  /** form */
  f: string;
  /** oss bucket */
  b: string;
  /** score */
  sc: number | null;
  /** icon */
  i: string | null;
  /** icon fallback */
  if: string | null;
};

export type SearchPage = {
  /** href */
  h: string;
  /** label */
  l: string;
  /** kind / hint */
  k: string;
  /** optional English alias (bilingual search) */
  a?: string;
};

export type SearchIndex = {
  agents: SearchAgent[];
  pages: SearchPage[];
};

const EMPTY: SearchIndex = { agents: [], pages: [] };
const RECENT_KEY = 'an-recent';
const RECENT_MAX = 8;

/** 读取构建期内联的索引；无 document（SSR）或解析失败时返回空索引 */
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

/** 记录一次访问（href 去重，最近的在最前） */
export function rememberVisit(href: string): void {
  if (!href || typeof localStorage === 'undefined') return;
  try {
    const next = [href, ...readRecent().filter((h) => h !== href)].slice(0, RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {}
}
