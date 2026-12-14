import excludedSlugs from './excluded-slugs.json';
export const FORM_ORDER = [
  'cli',
  'ide-plugin',
  'ide-app',
  'desktop',
  'browser',
  'framework',
  'platform',
  'autonomous',
  'assistant',
] as const;
export const FOCUS_FORMS = FORM_ORDER;
export const EXCLUDED_SLUGS = new Set<string>(excludedSlugs);
export const isListed = (r: { slug: string } | null | undefined): boolean =>
  !!r && !EXCLUDED_SLUGS.has(r.slug);
export const GRANS_UI = ['week', 'month'] as const;
export function fmt(n: number | null | undefined): string {
  if (n == null) return '—';
  if (Math.abs(n) >= 1_000_000_000_000) return `${(n / 1_000_000_000_000).toFixed(1)}T`;
  if (Math.abs(n) >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (Math.abs(n) >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (Math.abs(n) >= 10_000) return `${Math.round(n / 1_000)}k`;
  if (Math.abs(n) >= 1_000) return `${(n / 1_000).toFixed(1)}k`;
  return String(Math.round(n));
}
export function fmtPct(n: number | null | undefined): string {
  if (n == null) return '—';
  const v = n * 100;
  return `${(v > 0 ? '+' : '') + v.toFixed(1)}%`;
}
export function fmtSigned(n: number | null | undefined): string {
  if (n == null) return '—';
  return (n > 0 ? '+' : '') + fmt(n);
}
export const defaultSortFor = (g: string): string =>
  g === 'week' ? 'installs_delta_7d' : 'score';
export const rankUrl = (bucket: string, form: string, g: string): string =>
  `/top/${bucket}/${form}/${g}/`;
export type SourceLite = { kind: string; identifier: string; is_primary?: boolean };
export type InstallChannel =
  | 'npm'
  | 'pypi'
  | 'brew'
  | 'crates'
  | 'vscode'
  | 'chrome'
  | 'github'
  | 'site';
export type InstallInfo = {
  command: string | null;
  channel: InstallChannel;
  links: Array<{ label: string; href: string }>;
};
export function installInfo(sources: SourceLite[], homepage?: string | null): InstallInfo {
  const by = (k: string) => sources.find((s) => s.kind === k);
  const links: Array<{ label: string; href: string }> = [];
  const github = by('github');
  const npm = by('npm');
  const pypi = by('pypi');
  const brew = by('brew');
  const crates = by('crates');
  const vscode = by('vscode');
  const chrome = by('chrome');
  if (github) links.push({ label: 'GitHub', href: `https://github.com/${github.identifier}` });
  if (npm) links.push({ label: 'npm', href: `https://www.npmjs.com/package/${npm.identifier}` });
  if (pypi) links.push({ label: 'PyPI', href: `https://pypi.org/project/${pypi.identifier}/` });
  if (vscode)
    links.push({
      label: 'VS Code Marketplace',
      href: `https://marketplace.visualstudio.com/items?itemName=${vscode.identifier}`,
    });
  if (chrome) links.push({ label: 'Chrome Web Store', href: `https://chromewebstore.google.com/detail/${chrome.identifier}` });
  if (homepage) links.push({ label: 'Homepage', href: homepage });
  if (npm) return { command: `npm i -g ${npm.identifier}`, channel: 'npm', links };
  if (pypi) return { command: `pip install ${pypi.identifier}`, channel: 'pypi', links };
  if (brew) return { command: `brew install ${brew.identifier}`, channel: 'brew', links };
  if (crates) return { command: `cargo install ${crates.identifier}`, channel: 'crates', links };
  if (vscode) return { command: null, channel: 'vscode', links };
  if (chrome) return { command: null, channel: 'chrome', links };
  if (github) return { command: `git clone https://github.com/${github.identifier}.git`, channel: 'github', links };
  return { command: null, channel: 'site', links };
}
