import type { APIRoute } from 'astro';
import { loadModels } from '../../lib/data';
import { dataEndpoint } from '../../lib/export';
export const GET: APIRoute = dataEndpoint(loadModels, 'no model data');
