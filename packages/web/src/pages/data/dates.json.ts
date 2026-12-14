import type { APIRoute } from 'astro';
import { buildDatesExport, JSON_HEADERS } from '../../lib/export';
export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildDatesExport(), null, 2), { headers: JSON_HEADERS });
