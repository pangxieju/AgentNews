import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cli, DATA_DIR, errMsg, exists, githubHeaders, isMain, loadEnv, ROOT, readJsonOr, sortObj, writeJson } from './lib.js';

const MODELS_DIR = join(DATA_DIR, 'models'), ICON_DIR = join(ROOT, 'packages', 'web', 'public', 'icons', 'models'), MANIFEST_PATH = join(DATA_DIR, 'model-icons.json');
const AUTHOR_GITHUB: Record<string, string> = {
  deepseek: 'deepseek-ai', 'z-ai': 'zai-org', anthropic: 'anthropics', openai: 'openai', tencent: 'Tencent', moonshotai: 'MoonshotAI', nvidia: 'NVIDIA', minimax: 'MiniMaxAI', meta: 'meta-llama', 'meta-llama': 'meta-llama',
  google: 'google', qwen: 'QwenLM', xiaomi: 'XiaoMi', baidu: 'baidu', amazon: 'amazon-science', cohere: 'cohere-ai', 'x-ai': 'xai-org', mistralai: 'mistralai', 'bytedance-seed': 'bytedance-seed', bytedance: 'bytedance',
  microsoft: 'microsoft', ai21: 'AI21Labs', perplexity: 'perplexity-ai', nousresearch: 'NousResearch', '01-ai': '01-ai', thudm: 'THUDM', allenai: 'allenai', upstage: 'upstage', krutrim: 'krutrim-ai',
};
export type ModelIconEntry = { file: string; source: string; login: string };
export type ModelIconsFile = Record<string, ModelIconEntry>;
type Logger = (message: string) => void;
const readManifest = () => readJsonOr<ModelIconsFile>(MANIFEST_PATH, {}), ghHeaders = (token?: string) => githubHeaders('agentnews-model-icons', token);
async function avatarUrl(login: string, token?: string): Promise<string | null> {
  const res = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, { headers: ghHeaders(token), signal: AbortSignal.timeout(20_000) });
  return res.ok ? (((await res.json()) as { avatar_url?: string }).avatar_url ?? null) : null;
}
async function downloadImage(url: string, dest: string): Promise<void> {
  const res = await fetch(url, { headers: { 'User-Agent': 'agentnews-model-icons' }, signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith('image/')) throw new Error(`not an image: ${type}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 200) throw new Error('image too small');
  await writeFile(dest, buf);
}
export async function syncModelIcons(authors: string[], opts: { log?: Logger } = {}): Promise<{ fetched: number; manifest: ModelIconsFile }> {
  const log = opts.log ?? ((m: string) => console.log(m));
  if (process.env.SKIP_MODEL_ICONS === '1' || process.env.VITEST) return { fetched: 0, manifest: await readManifest() };
  const token = process.env.GITHUB_TOKEN?.trim(), manifest = await readManifest();
  await mkdir(ICON_DIR, { recursive: true });
  let fetched = 0;
  for (const author of [...new Set(authors)].sort()) {
    const login = AUTHOR_GITHUB[author]; if (!login) continue;
    const file = `${author.replace(/[^a-z0-9_-]/gi, '_')}.png`, dest = join(ICON_DIR, file), existsDest = await exists(dest);
    if (existsDest && manifest[author]?.file === file) continue;
    if (existsDest) { manifest[author] = { file, source: `https://github.com/${login}`, login }; continue; }
    try {
      const url = await avatarUrl(login, token);
      if (!url) { log(`[model-icons] ${author}: GitHub ${login} 无头像`); continue; }
      await downloadImage(`${url}${url.includes('?') ? '&' : '?'}s=192&v=4`, dest);
      manifest[author] = { file, source: `https://github.com/${login}`, login }; fetched++;
    } catch (e) { log(`[model-icons] ${author}: ${errMsg(e)}`); }
  }
  await writeJson(MANIFEST_PATH, sortObj(manifest, (a, b) => a.localeCompare(b)));
  return { fetched, manifest };
}
export async function authorsFromLatestSnapshot(): Promise<string[]> {
  const files = (await readdir(MODELS_DIR).catch(() => [])).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort(), latest = files[files.length - 1];
  if (!latest) return [];
  const snapshot = JSON.parse(await readFile(join(MODELS_DIR, latest), 'utf8')) as { authors?: Record<string, Array<{ author?: string }>>; windows?: Record<string, { top?: Array<{ author?: string }> }> };
  const authors = new Set<string>(), add = (list: Array<{ author?: string }>) => { for (const a of list) if (a.author) authors.add(a.author); };
  for (const list of Object.values(snapshot.authors ?? {})) add(list);
  for (const w of Object.values(snapshot.windows ?? {})) add(w.top ?? []);
  return [...authors];
}
if (isMain(import.meta.url)) cli(async () => {
  loadEnv();
  const authors = await authorsFromLatestSnapshot(), r = await syncModelIcons(authors);
  console.log(`[model-icons] 新增 ${r.fetched} 个，manifest ${Object.keys(r.manifest).length} 个厂商`);
});
