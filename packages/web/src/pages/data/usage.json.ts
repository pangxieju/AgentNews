import type { APIRoute } from 'astro';
import { loadUsage } from '../../lib/data';
import { dataEndpoint } from '../../lib/export';
export const GET: APIRoute = dataEndpoint(loadUsage, 'no usage data');
