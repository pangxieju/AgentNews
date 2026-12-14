import type { APIRoute } from 'astro';
import { loadPrompts } from '../../lib/data';
export const GET: APIRoute = () => {
  const data = loadPrompts();
  return new Response(JSON.stringify(data ?? { error: 'no prompt data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
