import type { APIRoute } from 'astro';
import { loadHardwareCatalog } from '../../lib/data';
import { dataEndpoint } from '../../lib/export';
export const GET: APIRoute = dataEndpoint(loadHardwareCatalog, 'no hardware catalog');
