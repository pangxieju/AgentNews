import type { APIRoute } from 'astro';
import { buildArchivesExport, JSON_HEADERS } from '../../lib/export';
export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildArchivesExport(), null, 2), { headers: JSON_HEADERS });
