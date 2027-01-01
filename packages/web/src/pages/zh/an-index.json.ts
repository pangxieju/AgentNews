import type { APIRoute } from 'astro';
import { buildSearchIndex } from '../../lib/search-index-build';

export const GET: APIRoute = () =>
  new Response(JSON.stringify(buildSearchIndex('zh')), {
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'public, max-age=300, stale-while-revalidate=86400',
    },
  });
