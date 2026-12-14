#!/usr/bin/env node
/**
 * 幂等迁移：给 D1 events 表补流量维度列。
 * 用法：node ops/migrate-analytics.mjs
 */
import { existsSync, readFileSync } from 'node:fs';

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
const columns = new Set((await d1('PRAGMA table_info(events)')).map((r) => r.name));
const wanted = [
  ['lang', 'TEXT'],
  ['ref', 'TEXT'],
  ['dev', 'TEXT'],
  ['utm', 'TEXT'],
  ['q', 'TEXT'],
  ['t', 'INTEGER'],
  ['sd', 'INTEGER'],
  ['dm', 'TEXT'],
  ['vid', 'TEXT'],
];
for (const [name, type] of wanted) {
  if (columns.has(name)) {
    console.log(`skip   ${name}`);
    continue;
  }
  await d1(`ALTER TABLE events ADD COLUMN ${name} ${type}`);
  console.log(`added  ${name}`);
}
await d1('CREATE INDEX IF NOT EXISTS idx_events_event_ts ON events(event, ts)');
await d1('CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events(session, ts)');
await d1(
  `CREATE TABLE IF NOT EXISTS stats_auth (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    user TEXT NOT NULL,
    salt TEXT NOT NULL,
    hash TEXT NOT NULL,
    updated INTEGER NOT NULL
  )`,
);
console.log('done');
