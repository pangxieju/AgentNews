import type { APIRoute } from 'astro';
import { loadHardware } from '../../lib/data';
import { dataEndpoint } from '../../lib/export';
export const GET: APIRoute = dataEndpoint(loadHardware, 'no hardware data');
