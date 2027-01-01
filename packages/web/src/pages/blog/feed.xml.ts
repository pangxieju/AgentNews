import type { APIRoute } from 'astro';
import { postExcerpt, postTitle, sortPosts } from '../../lib/blog';
import { escXml as esc, feedResponse, rssXml, toStamp } from '../../lib/feed';

export const GET: APIRoute = ({ site }) => {
  const base = site?.toString().replace(/\/$/, '') ?? 'https://agentnews-c5h.pages.dev';
  const posts = sortPosts();
  const buildStamp = toStamp(posts[0]?.date ?? '', true) ?? new Date().toUTCString();
  const entries = posts
    .map((post) => {
      const link = `${base}/blog/${post.slug}/`;
      const stamp = toStamp(post.date, true) ?? buildStamp;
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
  return feedResponse(
    rssXml({
      title: 'AgentNews · Field Notes',
      link: `${base}/blog/`,
      desc: 'Field notes on AI agents, models and how we score, compare and use them.',
      self: `${base}/blog/feed.xml`,
      buildStamp,
      entries,
    }),
    1800,
  );
};
