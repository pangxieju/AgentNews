import type { APIRoute } from 'astro';
export const GET: APIRoute = ({ site }) => {
  const base = site ?? new URL('https://agentnews.example.com');
  const body = [
    'User-agent: *',
    'Allow: /',
    '',
    '# 榜单页面可被索引；数据文件本身不参与索引',
    'Disallow: /*.json$',
    '',
    `Sitemap: ${new URL('sitemap-index.xml', base).href}`,
    '',
  ].join('\n');
  return new Response(body, {
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  });
};
