/**
 * 模型厂商图标：从 GitHub 组织头像拉取，落到站内静态目录。
 *
 * 为什么用 GitHub 头像：
 * - OpenRouter 的模型元信息只给 author slug / 名称，不给 logo；
 * - 各家官网 favicon / logo CDN 在 CI 里不稳定，GitHub org 头像是稳定的可缓存资源；
 * - 拉不到就由 AgentIcon 的首字母色块兜底，不影响页面。
 *
 * 只处理已知厂商（AUTHOR_GITHUB），新增厂商时在这里补一行映射即可。
 */
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const DATA_DIR = join(ROOT, 'data');
const MODELS_DIR = join(DATA_DIR, 'models');
const ICON_DIR = join(ROOT, 'packages', 'web', 'public', 'icons', 'models');
const MANIFEST_PATH = join(DATA_DIR, 'model-icons.json');

/** OpenRouter author slug → GitHub org / user */
const AUTHOR_GITHUB: Record<string, string> = {
  deepseek: 'deepseek-ai',
  'z-ai': 'zai-org',
  anthropic: 'anthropics',
  openai: 'openai',
  tencent: 'Tencent',
  moonshotai: 'MoonshotAI',
  nvidia: 'NVIDIA',
  minimax: 'MiniMaxAI',
  meta: 'meta-llama',
  'meta-llama': 'meta-llama',
  google: 'google',
  qwen: 'QwenLM',
  xiaomi: 'XiaoMi',
  baidu: 'baidu',
  amazon: 'amazon-science',
  cohere: 'cohere-ai',
  'x-ai': 'xai-org',
  mistralai: 'mistralai',
  'bytedance-seed': 'bytedance-seed',
  bytedance: 'bytedance',
  microsoft: 'microsoft',
  ai21: 'AI21Labs',
  perplexity: 'perplexity-ai',
  nousresearch: 'NousResearch',
  '01-ai': '01-ai',
  thudm: 'THUDM',
  allenai: 'allenai',
  upstage: 'upstage',
  krutrim: 'krutrim-ai',
};

export type ModelIconEntry = {
  file: string;
  source: string;
  login: string;
};

export type ModelIconsFile = Record<string, ModelIconEntry>;

type Logger = (message: string) => void;

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function readManifest(): Promise<ModelIconsFile> {
  try {
    return JSON.parse(await readFile(MANIFEST_PATH, 'utf8')) as ModelIconsFile;
  } catch {
    return {};
  }
}

function headers(token?: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'agentnews-model-icons',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

async function avatarUrl(login: string, token?: string): Promise<string | null> {
  const res = await fetch(`https://api.github.com/users/${encodeURIComponent(login)}`, {
    headers: headers(token),
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { avatar_url?: string };
  return json.avatar_url ?? null;
}

async function downloadImage(url: string, dest: string): Promise<void> {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'agentnews-model-icons' },
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const type = res.headers.get('content-type') ?? '';
  if (!type.startsWith('image/')) throw new Error(`not an image: ${type}`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length < 200) throw new Error('image too small');
  await writeFile(dest, buf);
}

function sortManifest(m: ModelIconsFile): ModelIconsFile {
  return Object.fromEntries(Object.entries(m).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * 补齐指定作者的图标；只下载缺失项，不覆盖已有文件。
 * 返回新增数量和当前 manifest。
 */
export async function syncModelIcons(
  authors: string[],
  opts: { log?: Logger } = {},
): Promise<{ fetched: number; manifest: ModelIconsFile }> {
  const log = opts.log ?? ((m: string) => console.log(m));
  if (process.env.SKIP_MODEL_ICONS === '1' || process.env.VITEST) {
    return { fetched: 0, manifest: await readManifest() };
  }
  const token = process.env.GITHUB_TOKEN?.trim();
  const manifest = await readManifest();
  await mkdir(ICON_DIR, { recursive: true });

  let fetched = 0;
  for (const author of [...new Set(authors)].sort()) {
    const login = AUTHOR_GITHUB[author];
    if (!login) continue;
    const file = `${author.replace(/[^a-z0-9_-]/gi, '_')}.png`;
    const dest = join(ICON_DIR, file);
    const exists = await fileExists(dest);
    if (exists && manifest[author]?.file === file) continue;
    if (exists) {
      manifest[author] = { file, source: `https://github.com/${login}`, login };
      continue;
    }
    try {
      const url = await avatarUrl(login, token);
      if (!url) {
        log(`[model-icons] ${author}: GitHub ${login} 无头像`);
        continue;
      }
      await downloadImage(`${url}${url.includes('?') ? '&' : '?'}s=192&v=4`, dest);
      manifest[author] = { file, source: `https://github.com/${login}`, login };
      fetched++;
    } catch (e) {
      log(`[model-icons] ${author}: ${e instanceof Error ? e.message : e}`);
    }
  }

  await mkdir(dirname(MANIFEST_PATH), { recursive: true });
  await writeFile(MANIFEST_PATH, `${JSON.stringify(sortManifest(manifest), null, 2)}\n`);
  return { fetched, manifest };
}

/** 从最新模型快照里收集所有出现过的 author */
export async function authorsFromLatestSnapshot(): Promise<string[]> {
  const files = (await readdir(MODELS_DIR).catch(() => []))
    .filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
    .sort();
  const latest = files[files.length - 1];
  if (!latest) return [];
  const snapshot = JSON.parse(await readFile(join(MODELS_DIR, latest), 'utf8')) as {
    authors?: Record<string, Array<{ author?: string }>>;
    windows?: Record<string, { top?: Array<{ author?: string }> }>;
  };
  const authors = new Set<string>();
  for (const list of Object.values(snapshot.authors ?? {})) {
    for (const a of list) if (a.author) authors.add(a.author);
  }
  for (const w of Object.values(snapshot.windows ?? {})) {
    for (const m of w.top ?? []) if (m.author) authors.add(m.author);
  }
  return [...authors];
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  for (const file of ['.env.local', '.env']) {
    try {
      process.loadEnvFile(join(ROOT, file));
    } catch {}
  }
  authorsFromLatestSnapshot()
    .then((authors) => syncModelIcons(authors))
    .then((r) => {
      console.log(`[model-icons] 新增 ${r.fetched} 个，manifest ${Object.keys(r.manifest).length} 个厂商`);
    })
    .catch((e: unknown) => {
      console.error(e);
      process.exit(1);
    });
}