import type { APIRoute } from 'astro';
import { loadUsage } from '../../lib/data';
export const GET: APIRoute = () => {
  const data = loadUsage();
  return new Response(JSON.stringify(data ?? { error: 'no usage data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
