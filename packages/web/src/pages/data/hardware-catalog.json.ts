import type { APIRoute } from 'astro';
import { loadHardwareCatalog } from '../../lib/data';
export const GET: APIRoute = () => {
  const data = loadHardwareCatalog();
  return new Response(JSON.stringify(data ?? { error: 'no hardware catalog' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
