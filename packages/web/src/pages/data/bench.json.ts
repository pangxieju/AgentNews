import type { APIRoute } from 'astro';
import { loadBench } from '../../lib/data';
import { dataEndpoint } from '../../lib/export';
export const GET: APIRoute = dataEndpoint(loadBench, 'no benchmark data');
