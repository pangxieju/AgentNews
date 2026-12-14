import type { APIRoute } from 'astro';
import { loadExternal } from '../../lib/data';
export const GET: APIRoute = () => {
  const data = loadExternal();
  return new Response(JSON.stringify(data ?? { error: 'no external data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
