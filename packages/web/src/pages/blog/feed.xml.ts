import type { APIRoute } from 'astro';
import { postExcerpt, postTitle, sortPosts } from '../../lib/blog';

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
  const posts = sortPosts();
  const buildStamp = toStamp(posts[0]?.date ?? '') ?? new Date().toUTCString();
  const entries = posts
    .map((post) => {
      const link = `${base}/blog/${post.slug}/`;
      const stamp = toStamp(post.date) ?? buildStamp;
      return `    <item>
      <title>${esc(postTitle(post, 'en'))}</title>
      <link>${esc(link)}</link>
      <guid isPermaLink="true">${esc(link)}</guid>
      <pubDate>${stamp}</pubDate>
      <category>${esc(post.category)}</category>
      <description>${esc(postExcerpt(post, 'en'))}</description>
    </item>`;
    })
    .join('\n');
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>AgentNews · Field Notes</title>
    <link>${esc(`${base}/blog/`)}</link>
    <description>Field notes on AI agents, models and how we score, compare and use them.</description>
    <language>en</language>
    <atom:link href="${esc(`${base}/blog/feed.xml`)}" rel="self" type="application/rss+xml" />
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
