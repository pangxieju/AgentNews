import type { APIRoute } from 'astro';
import { loadArchive, loadArchives } from '../../../lib/data';
import { JSON_HEADERS } from '../../../lib/export';
export function getStaticPaths() {
  return loadArchives().map((a) => ({ params: { label: a.label } }));
}
export const GET: APIRoute = ({ params }) => {
  const label = params.label ?? '';
  const data = loadArchive(label);
  if (!data) return new Response('{"error":"not found"}', { status: 404, headers: JSON_HEADERS });
  return new Response(JSON.stringify(data, null, 2), { headers: JSON_HEADERS });
};
