import type { APIRoute } from 'astro';
import { loadExternal } from '../../lib/data';

/** /data/external.json —— 外部公开评测（Terminal-Bench / SWE-bench / Aider polyglot）原始汇总 */
export const GET: APIRoute = () => {
  const data = loadExternal();
  return new Response(JSON.stringify(data ?? { error: 'no external data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};