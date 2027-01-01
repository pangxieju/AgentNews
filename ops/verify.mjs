#!/usr/bin/env node
/**
 * 并行 + 增量校验器。
 *
 *   pnpm verify        全套（validate / typecheck / lint / test / check / build）
 *   pnpm verify:fast   不跑 build（内循环）
 *   pnpm verify --force        忽略缓存重跑
 *   pnpm verify --only=test,lint
 *
 * 缓存按「输入文件 mtime+size + 命令」哈希存在 .cache/verify/，
 * 未改动的步骤直接命中，通常 < 0.5s 返回；改了哪块只重跑相关步骤。
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CACHE_DIR = path.join(ROOT, '.cache', 'verify');
const IGNORE_DIRS = new Set([
  'node_modules',
  'dist',
  '.astro',
  '.cache',
  '.git',
  '.wrangler',
  '.tmp-shots',
]);

const ALL_EXTS = ['.ts', '.tsx', '.mjs', '.js', '.json', '.astro', '.yaml', '.yml', '.css', '.html'];
const CODE_EXTS = ['.ts', '.tsx', '.mjs', '.js', '.json', '.yaml'];

/** @type {{name: string, cmd: string, inputs: string[], exts?: string[], allowExts?: string[]}[]} */
const STEPS = [
  {
    name: 'validate',
    cmd: 'pnpm validate',
    inputs: [
      'agents.yaml',
      'package.json',
      'pnpm-lock.yaml',
      'packages/core/src',
      'packages/pipeline/src',
    ],
    exts: CODE_EXTS,
  },
  {
    name: 'typecheck',
    cmd: 'pnpm typecheck',
    inputs: [
      'package.json',
      'pnpm-lock.yaml',
      'tsconfig.json',
      'packages/core',
      'packages/pipeline',
      'packages/web',
    ],
    exts: CODE_EXTS,
  },
  {
    name: 'lint',
    cmd: 'pnpm lint',
    inputs: ['biome.json', 'package.json', 'packages', 'ops'],
    exts: CODE_EXTS,
  },
  {
    name: 'test',
    cmd: 'pnpm test',
    inputs: ['package.json', 'pnpm-lock.yaml', 'packages'],
    exts: CODE_EXTS,
  },
  {
    name: 'check',
    cmd: 'pnpm check',
    inputs: [
      'package.json',
      'pnpm-lock.yaml',
      'tsconfig.json',
      'packages/core',
      'packages/web',
    ],
    exts: ALL_EXTS,
  },
  {
    name: 'build',
    cmd: 'pnpm build',
    inputs: ['package.json', 'pnpm-lock.yaml', 'agents.yaml', 'packages', 'data'],
    exts: ALL_EXTS,
  },
];

const argv = process.argv.slice(2);
const force = argv.includes('--force');
const noBuild = argv.includes('--no-build');
const onlyArg = argv.find((a) => a.startsWith('--only='));
const only = onlyArg ? new Set(onlyArg.slice('--only='.length).split(',').filter(Boolean)) : null;

function walk(abs, exts, out) {
  let st;
  try {
    st = fs.lstatSync(abs);
  } catch {
    return;
  }
  if (st.isDirectory()) {
    if (IGNORE_DIRS.has(path.basename(abs))) return;
    for (const entry of fs.readdirSync(abs)) {
      walk(path.join(abs, entry), exts, out);
    }
  } else if (st.isFile()) {
    if (exts && !exts.includes(path.extname(abs))) return;
    out.push(abs);
  }
}

function fingerprint(step) {
  const files = [];
  for (const rel of step.inputs) {
    walk(path.join(ROOT, rel), step.exts ?? ALL_EXTS, files);
  }
  files.sort();
  const h = createHash('sha256');
  h.update(step.cmd);
  h.update(process.version);
  for (const f of files) {
    const st = fs.statSync(f);
    h.update(path.relative(ROOT, f));
    h.update(`:${st.size}:${st.mtimeMs}\n`);
  }
  return h.digest('hex');
}

function runStep(step) {
  return new Promise((resolve) => {
    const start = Date.now();
    const child = spawn(step.cmd, {
      cwd: ROOT,
      shell: true,
      env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' },
    });
    let output = '';
    child.stdout.on('data', (d) => {
      output += d;
    });
    child.stderr.on('data', (d) => {
      output += d;
    });
    child.on('close', (code) => {
      resolve({ name: step.name, ok: code === 0, ms: Date.now() - start, output });
    });
  });
}

function readCache(name, key) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(CACHE_DIR, `${name}.json`), 'utf8'));
    return j.key === key && j.ok ? j : null;
  } catch {
    return null;
  }
}

function writeCache(name, key, ms) {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  fs.writeFileSync(
    path.join(CACHE_DIR, `${name}.json`),
    JSON.stringify({ key, ok: true, ms, at: new Date().toISOString() }),
  );
}

const selected = STEPS.filter(
  (s) => (!only || only.has(s.name)) && !(noBuild && s.name === 'build'),
);
if (selected.length === 0) {
  console.error('没有匹配的步骤');
  process.exit(1);
}

const totalStart = Date.now();
const toRun = [];
const results = [];

for (const step of selected) {
  const key = fingerprint(step);
  const cached = force ? null : readCache(step.name, key);
  if (cached) {
    results.push({ name: step.name, ok: true, cached: true, ms: 0 });
    console.log(`✓ ${step.name} (cached)`);
  } else {
    toRun.push({ step, key });
  }
}

const settled = await Promise.all(
  toRun.map(async ({ step, key }) => {
    const r = await runStep(step);
    if (r.ok) writeCache(step.name, key, r.ms);
    return r;
  }),
);

let failed = false;
for (const r of settled) {
  results.push(r);
  if (r.ok) {
    console.log(`✓ ${r.name} ${(r.ms / 1000).toFixed(2)}s`);
  } else {
    failed = true;
    console.error(`✗ ${r.name} ${(r.ms / 1000).toFixed(2)}s`);
    const tail = r.output.length > 12000 ? r.output.slice(-12000) : r.output;
    console.error(tail);
  }
}

const total = Date.now() - totalStart;
const ran = settled.length;
console.log(
  `\n${failed ? '失败' : '全部通过'}：${selected.length} 步，实际执行 ${ran} 步，用时 ${(total / 1000).toFixed(2)}s`,
);
process.exit(failed ? 1 : 0);
