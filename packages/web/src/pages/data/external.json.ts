import type { APIRoute } from 'astro';
import { loadExternal } from '../../lib/data';
import { dataEndpoint } from '../../lib/export';
export const GET: APIRoute = dataEndpoint(loadExternal, 'no external data');
