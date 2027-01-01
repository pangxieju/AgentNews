import type { APIRoute } from 'astro';
import { loadLatestScores } from '../lib/data';
import { escXml as esc, feedResponse, rssXml, toStamp } from '../lib/feed';
import { isListed } from '../lib/shared';

export const GET: APIRoute = ({ site }) => {
  const base = site?.toString().replace(/\/$/, '') ?? 'https://agentnews-c5h.pages.dev';
  const data = loadLatestScores();
  const date = data?.date ?? '';
  const rows = (data?.rows ?? [])
    .filter(isListed)
    .filter((r) => r.score != null)
    .sort(
      (a, b) =>
        (b.score ?? 0) - (a.score ?? 0) ||
        (a.rank_in_form ?? 999) - (b.rank_in_form ?? 999) ||
        a.slug.localeCompare(b.slug),
    );
  const buildStamp = toStamp(date) ?? new Date().toUTCString();
  const items = rows.slice(0, 30).map((r) => {
    const link = `${base}/agent/${r.slug}/`;
    const stamp = toStamp(r.metrics?.last_release) ?? toStamp(r.metrics?.last_commit) ?? buildStamp;
    const rank = r.rank_in_form ?? '—';
    const title = `${r.name ?? r.slug} · score ${r.score} · rank #${rank} (${r.form})`;
    const desc = `AgentNews snapshot ${date}. form ${r.form}, ${r.oss_bucket === 'open' ? 'open source' : 'closed source'}, data level ${r.data_level}.`;
    return `    <item>
      <title>${esc(title)}</title>
      <link>${esc(link)}</link>
      <guid isPermaLink="false">${esc(`${r.slug}@${date}`)}</guid>
      <pubDate>${stamp}</pubDate>
      <description>${esc(desc)}</description>
    </item>`;
  });
  return feedResponse(
    rssXml({
      title: 'AgentNews · AI Agent Index',
      link: `${base}/`,
      desc: 'AI agent rankings across terminal, IDE plugin, AI IDE, desktop, browser, framework, platform, autonomous and assistant forms. One snapshot per day, top 30 listed agents.',
      self: `${base}/feed.xml`,
      buildStamp,
      entries: items.join('\n'),
    }),
    3600,
  );
};
