import type { APIRoute } from 'astro';
import { loadPrompts } from '../../lib/data';
import { dataEndpoint } from '../../lib/export';
export const GET: APIRoute = dataEndpoint(loadPrompts, 'no prompt data');
