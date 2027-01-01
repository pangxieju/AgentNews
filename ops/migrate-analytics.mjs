#!/usr/bin/env node
import { d1Client } from './lib/common.mjs';

const d1 = d1Client('7993bc4f-bb1b-4791-8c47-1086ccc96006');
const columns = new Set((await d1('PRAGMA table_info(events)')).map((r) => r.name));
const wanted = [['lang', 'TEXT'], ['ref', 'TEXT'], ['dev', 'TEXT'], ['utm', 'TEXT'], ['q', 'TEXT'], ['t', 'INTEGER'], ['sd', 'INTEGER'], ['dm', 'TEXT'], ['vid', 'TEXT']];
for (const [name, type] of wanted) {
  if (columns.has(name)) { console.log(`skip   ${name}`); continue; }
  await d1(`ALTER TABLE events ADD COLUMN ${name} ${type}`);
  console.log(`added  ${name}`);
}
await d1('CREATE INDEX IF NOT EXISTS idx_events_event_ts ON events(event, ts)');
await d1('CREATE INDEX IF NOT EXISTS idx_events_session_ts ON events(session, ts)');
await d1('CREATE TABLE IF NOT EXISTS stats_auth (id INTEGER PRIMARY KEY CHECK (id = 1), user TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, updated INTEGER NOT NULL)');
console.log('done');
