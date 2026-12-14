import type { APIRoute } from 'astro';
import { loadModels } from '../../lib/data';
export const GET: APIRoute = () => {
  const data = loadModels();
  return new Response(JSON.stringify(data ?? { error: 'no model data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
