import type { APIRoute } from 'astro';
import { escXml as esc, feedResponse, rssXml, toStamp } from '../../lib/feed';
import { loadNews, newsSummary, newsTitle, sortNews } from '../../lib/news';

export const GET: APIRoute = ({ site }) => {
  const base = site?.toString().replace(/\/$/, '') ?? 'https://agentnews-c5h.pages.dev';
  const feed = loadNews();
  const items = sortNews(feed.items).slice(0, 40);
  const buildStamp = toStamp(feed.updated, true) ?? new Date().toUTCString();
  const entries = items
    .map((item) => {
      const link = item.url;
      const title = newsTitle(item, 'en');
      const summary = newsSummary(item, 'en');
      const stamp = toStamp(item.date, true) ?? buildStamp;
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
  return feedResponse(
    rssXml({
      title: 'AgentNews · AI News',
      link: `${base}/news/`,
      desc: 'Curated daily AI agent, model and industry news, picked from primary sources.',
      self: `${base}/news/feed.xml`,
      buildStamp,
      entries,
    }),
    1800,
  );
};
