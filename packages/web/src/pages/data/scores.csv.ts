import type { APIRoute } from 'astro';
import { buildScoresCsv } from '../../lib/export';
export const GET: APIRoute = () =>
  new Response(buildScoresCsv(), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': 'attachment; filename="agentnews-scores.csv"',
      'access-control-allow-origin': '*',
      'cache-control': 'public, max-age=600, must-revalidate',
    },
  });
