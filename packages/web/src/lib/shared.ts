import excludedSlugs from './excluded-slugs.json';
export const FORM_ORDER = ['cli', 'ide-plugin', 'ide-app', 'desktop', 'browser', 'framework', 'platform', 'autonomous', 'assistant'] as const;
export const FOCUS_FORMS = FORM_ORDER;
export const EXCLUDED_SLUGS = new Set<string>(excludedSlugs);
export const isListed = (r: { slug: string } | null | undefined): boolean => !!r && !EXCLUDED_SLUGS.has(r.slug);
export const GRANS_UI = ['week', 'month'] as const;
export function fmt(n: number | null | undefined): string {
  if (n == null) return '—';
  const a = Math.abs(n);
  if (a >= 1e12) return `${(n / 1e12).toFixed(1)}T`; if (a >= 1e9) return `${(n / 1e9).toFixed(1)}B`; if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${Math.round(n / 1e3)}k`;
  if (a >= 1e3) return `${(n / 1e3).toFixed(1)}k`;
  return String(Math.round(n));
}
export function fmtPct(n: number | null | undefined): string { if (n == null) return '—'; const v = n * 100; return `${(v > 0 ? '+' : '') + v.toFixed(1)}%`; }
export function fmtSigned(n: number | null | undefined): string { return n == null ? '—' : (n > 0 ? '+' : '') + fmt(n); }
export const defaultSortFor = (g: string): string => (g === 'week' ? 'installs_delta_7d' : 'score');
export const rankUrl = (bucket: string, form: string, g: string): string => `/top/${bucket}/${form}/${g}/`;
export type SourceLite = { kind: string; identifier: string; is_primary?: boolean };
export type InstallChannel = 'npm' | 'pypi' | 'brew' | 'crates' | 'vscode' | 'chrome' | 'github' | 'site';
export type InstallInfo = { command: string | null; channel: InstallChannel; links: Array<{ label: string; href: string }> };
const LINK_OF: Array<[string, string, (id: string) => string]> = [
  ['github', 'GitHub', (id) => `https://github.com/${id}`], ['npm', 'npm', (id) => `https://www.npmjs.com/package/${id}`], ['pypi', 'PyPI', (id) => `https://pypi.org/project/${id}/`],
  ['vscode', 'VS Code Marketplace', (id) => `https://marketplace.visualstudio.com/items?itemName=${id}`], ['chrome', 'Chrome Web Store', (id) => `https://chromewebstore.google.com/detail/${id}`],
];
const CMD_OF: Array<[InstallChannel, string, (id: string) => string]> = [
  ['npm', 'npm', (id) => `npm i -g ${id}`], ['pypi', 'pypi', (id) => `pip install ${id}`], ['brew', 'brew', (id) => `brew install ${id}`],
  ['crates', 'crates', (id) => `cargo install ${id}`], ['vscode', 'vscode', () => ''], ['chrome', 'chrome', () => ''], ['github', 'github', (id) => `git clone https://github.com/${id}.git`],
];
export function installInfo(sources: SourceLite[], homepage?: string | null): InstallInfo {
  const by = (k: string) => sources.find((s) => s.kind === k), links: Array<{ label: string; href: string }> = [];
  for (const [kind, label, href] of LINK_OF) { const s = by(kind); if (s) links.push({ label, href: href(s.identifier) }); }
  if (homepage) links.push({ label: 'Homepage', href: homepage });
  for (const [channel, kind, cmd] of CMD_OF) { const s = by(kind); if (s) return { command: cmd(s.identifier) || null, channel, links }; }
  return { command: null, channel: 'site', links };
}
