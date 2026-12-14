import type { APIRoute } from 'astro';
import { loadNews, newsSummary, newsTitle, sortNews } from '../../lib/news';

const esc = (v: unknown): string =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');

const toStamp = (date: string): string | null => {
  if (!date) return null;
  const d = new Date(`${date}T08:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d.toUTCString();
};

export const GET: APIRoute = ({ site }) => {
  const base = site?.toString().replace(/\/$/, '') ?? 'https://agentnews-c5h.pages.dev';
  const feed = loadNews();
  const items = sortNews(feed.items).slice(0, 40);
  const buildStamp = toStamp(feed.updated) ?? new Date().toUTCString();
  const entries = items
    .map((item) => {
      const link = item.url;
      const title = newsTitle(item, 'en');
      const summary = newsSummary(item, 'en');
      const stamp = toStamp(item.date) ?? buildStamp;
      return `    <item>
      <title>${esc(title)}</title>
      <link>${esc(link)}</link>
      <guid isPermaLink="true">${esc(link)}</guid>
      <pubDate>${stamp}</pubDate>
      <category>${esc(item.category)}</category>
      <source url="${esc(item.url)}">${esc(item.source)}</source>
      <description>${esc(summary || title)}</description>
    </item>`;
    })
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>AgentNews · AI News</title>
    <link>${esc(`${base}/news/`)}</link>
    <description>Curated daily AI agent, model and industry news, picked from primary sources.</description>
    <language>en</language>
    <atom:link href="${esc(`${base}/news/feed.xml`)}" rel="self" type="application/rss+xml" />
    <lastBuildDate>${buildStamp}</lastBuildDate>
${entries}
  </channel>
</rss>`;
  return new Response(xml, {
    headers: {
      'content-type': 'application/rss+xml; charset=utf-8',
      'cache-control': 'public, max-age=1800',
    },
  });
};
