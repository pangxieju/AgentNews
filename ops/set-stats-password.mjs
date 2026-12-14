#!/usr/bin/env node
import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

/**
 * 设置 / 重置私有统计看板密码。
 *
 * 用法：
 *   node ops/set-stats-password.mjs                     # 默认用户名 agentnews，自动生成强密码
 *   node ops/set-stats-password.mjs --user=me           # 指定用户名
 *   node ops/set-stats-password.mjs --user=me --pass=…  # 指定密码（会进入 shell 历史，慎用）
 *
 * 只把 PBKDF2 哈希写入 D1，不保存明文。密码只在生成时打印一次。
 */

const D1_ID = '7993bc4f-bb1b-4791-8c47-1086ccc96006';
for (const f of ['.env.local', '.env']) {
  if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
const token = process.env.CLOUDFLARE_API_TOKEN;
const account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token || !account) {
  console.error('缺少 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID');
  process.exit(1);
}

const arg = (name) => {
  const hit = process.argv.slice(2).find((a) => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : '';
};

const user = arg('user') || 'agentnews';
let pass = arg('pass');
const generated = !pass;
if (!pass) pass = randomBytes(12).toString('base64url');
if (pass.length < 10) {
  console.error('密码至少 10 个字符');
  process.exit(1);
}

const salt = randomBytes(16).toString('base64');
const hash = pbkdf2Sync(pass, Buffer.from(salt, 'base64'), 25_000, 32, 'sha256').toString('hex');

async function d1(sql, params = []) {
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${account}/d1/database/${D1_ID}/query`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sql, params }),
    },
  );
  const json = await res.json();
  if (!json.success) throw new Error(JSON.stringify(json.errors ?? json));
  return json.result?.[0]?.results ?? [];
}

await d1(
  `CREATE TABLE IF NOT EXISTS stats_auth (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    user TEXT NOT NULL,
    salt TEXT NOT NULL,
    hash TEXT NOT NULL,
    updated INTEGER NOT NULL
  )`,
);
await d1(
  `INSERT INTO stats_auth (id, user, salt, hash, updated) VALUES (1, ?, ?, ?, ?)
   ON CONFLICT(id) DO UPDATE SET user = excluded.user, salt = excluded.salt, hash = excluded.hash, updated = excluded.updated`,
  [user, salt, hash, Date.now()],
);

console.log('\n私有统计账号已更新\n');
console.log(`  用户名  ${user}`);
if (generated) console.log(`  密码    ${pass}    ← 只显示这一次，请立即保存`);
else console.log('  密码    已使用你通过 --pass 传入的值');
console.log('  地址    https://agentnews-c5h.pages.dev/stats/');
console.log('\n浏览器会弹出 Basic Auth 登录框。修改密码：重新运行本脚本。\n');
