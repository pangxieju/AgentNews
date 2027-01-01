import { formLabel, type Lang, pathFor, t } from '../i18n/dict';
import { loadAgentsMeta, loadLatestScores } from './data';
import { PODCASTS } from './podcasts';
import type { SearchAgent, SearchIndex, SearchPage } from './search-index';
import { FOCUS_FORMS, isListed, rankUrl } from './shared';

/** 构建搜索索引（构建期 / 端点用；Base.astro 不再把索引内联进每个页面） */
export function buildSearchIndex(lang: Lang): SearchIndex {
  const rows = loadLatestScores()?.rows ?? [], agentsMeta = loadAgentsMeta();
  const agents: SearchAgent[] = rows.filter(isListed).map((r) => {
    const m = agentsMeta[r.slug];
    return { s: r.slug, n: r.name ?? r.slug, v: m?.vendor ?? null, f: r.form, b: r.oss_bucket, sc: r.score, i: m?.icon ?? null, if: m?.iconFallback ?? null };
  });
  const T = (key: string) => t(lang, key);
  const pages: SearchPage[] = [
    { h: pathFor(lang, '/'), l: T('nav.index'), k: T('app.tagline'), a: 'Index home' }, { h: pathFor(lang, '/news/'), l: T('nav.news'), k: T('news.eyebrow'), a: 'AI news daily' },
    { h: pathFor(lang, '/blog/'), l: T('blog.title'), k: T('nav.blog'), a: 'Blog field notes' }, { h: pathFor(lang, '/podcast/'), l: T('podcast.title'), k: T('nav.podcast'), a: 'Podcast listening list' },
    { h: pathFor(lang, '/video/'), l: T('video.title'), k: T('nav.video'), a: 'AI video talks' },
    ...PODCASTS.map((show) => ({ h: pathFor(lang, `/podcast/${show.slug}/`), l: show.name, k: T('nav.podcast'), a: `${show.hosts} ${show.tags.join(' ')}` })),
    { h: pathFor(lang, '/best/coding/'), l: T('nav.bestCoding'), k: T('best.crumb'), a: 'Best coding agents' }, { h: pathFor(lang, '/best/research/'), l: T('nav.bestResearch'), k: T('best.crumb'), a: 'Best research agents' },
    { h: pathFor(lang, '/best/automation/'), l: T('nav.bestAutomation'), k: T('best.crumb'), a: 'Best automation agents' },
    { h: pathFor(lang, rankUrl('open', 'all', 'month')), l: T('rank.titleOpen'), k: T('nav.board'), a: 'Open board' }, { h: pathFor(lang, rankUrl('closed', 'all', 'month')), l: T('rank.titleClosed'), k: T('nav.board'), a: 'Closed board' },
    { h: pathFor(lang, '/bench/'), l: T('nav.bench'), k: T('search.bench'), a: 'Bench benchmark' }, { h: pathFor(lang, '/usage/'), l: T('nav.usage'), k: T('nav.usage'), a: 'Usage OpenRouter' },
    { h: pathFor(lang, '/usage/models/'), l: T('search.models'), k: T('nav.usage'), a: 'Models model usage' }, { h: pathFor(lang, '/hardware/'), l: T('nav.hardware'), k: T('search.hardware'), a: 'Hardware GPU prices H100 B200 RTX memory RAM HBM laptop storage SSD' },
    { h: pathFor(lang, '/compare/'), l: T('compare.title'), k: T('nav.compare'), a: 'Compare diff' }, { h: pathFor(lang, '/forms/'), l: T('nav.forms'), k: T('forms.crumb'), a: 'Form guides overview pick by form' },
    { h: pathFor(lang, '/about/'), l: T('about.title'), k: T('nav.method'), a: 'Method about' }, { h: pathFor(lang, '/data/'), l: T('data.title'), k: T('footer.data'), a: 'Data download' },
    { h: pathFor(lang, '/sponsor/'), l: lang === 'en' ? 'Sponsor' : '赞助合作', k: lang === 'en' ? 'Media kit and placements' : '媒体包与版位', a: 'Sponsor media kit advertising placements' },
    ...FOCUS_FORMS.map((f) => ({ h: pathFor(lang, `/forms/${f}/`), l: formLabel(lang, f), k: T('forms.crumb'), a: `${formLabel('en', f)} form guide` })),
  ];
  return { agents, pages };
}
