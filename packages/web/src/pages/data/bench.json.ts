import type { APIRoute } from 'astro';
import { loadBench } from '../../lib/data';
export const GET: APIRoute = () => {
  const data = loadBench();
  return new Response(JSON.stringify(data ?? { error: 'no benchmark data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
