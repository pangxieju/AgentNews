import type { APIRoute } from 'astro';
import { loadHardware } from '../../lib/data';
export const GET: APIRoute = () => {
  const data = loadHardware();
  return new Response(JSON.stringify(data ?? { error: 'no hardware data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
