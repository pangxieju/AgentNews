import type { APIRoute } from 'astro';
import { buildScoresExport, JSON_HEADERS } from '../../../lib/export';
export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildScoresExport(), null, 2), { headers: JSON_HEADERS });
