import { useEffect, useMemo, useState } from 'preact/hooks';
import { bucketText, flagLabel, formLabel, granLabel, type Lang, pathFor, t } from '../i18n/dict';
import { visit } from '../lib/nav';
import { togglePin } from '../lib/pins';
import { defaultSortFor, FOCUS_FORMS, fmt, fmtSigned, GRANS_UI, isListed, rankUrl } from '../lib/shared';
import AgentIcon from './AgentIcon';
import { badgeClass, highlight, pinQuery, SearchSvg, toast, usePins } from './ui';
export type RankRow = {
  slug: string; name: string; vendor: string | null; form: string; oss_bucket: string; score: number | null; rank_in_form: number | null;
  delta_1d: number | null; delta_7d: number | null; rank_prev_d7: number | null; rank_prev_d30: number | null;
  installs_delta_7d?: number | null; installs_delta_30d?: number | null; growth_30d_pct: number | null;
  metrics: { stars: number | null; installs: number | null; activity: number | null; openrouter_tokens_month?: number | null };
  flags: string[]; data_level: string; last_release?: string | null; license?: string | null;
};
export type IconMeta = { icon: string | null; iconFallback: string | null };
interface Props { rows: RankRow[]; meta: Record<string, IconMeta>; bucket: string; form: string; g: string; lang: Lang; baseline7: string | null; baseline30: string | null }
type SortKey = 'score' | 'installs' | 'activity' | 'openrouter_tokens_month' | 'last_release' | 'license' | 'data_level' | 'delta_1d' | 'delta_7d' | 'installs_delta_7d' | 'installs_delta_30d' | 'move';
type Col = { key: SortKey; label: string; get: (r: RankRow) => number | null; show: (rows: RankRow[]) => boolean; format: (r: RankRow) => string; bar?: boolean; sortable?: boolean };
const signedTone = (text: string): string | undefined => (text.startsWith('+') ? 'up' : text.startsWith('-') ? 'down' : undefined);
const releaseTs = (v: string | null | undefined): number | null => { if (!v) return null; const ts = Date.parse(v); return Number.isNaN(ts) ? null : ts; };
type MoveState = 'up' | 'down' | 'same' | 'new' | 'none';
type Move = { state: MoveState; delta: number | null; prev: number | null };
function moveOf(r: RankRow, gran: string, hasBase: boolean): Move {
  if (!hasBase || r.rank_in_form == null) return { state: 'none', delta: null, prev: null };
  const prev = gran === 'month' ? r.rank_prev_d30 : r.rank_prev_d7;
  if (prev == null) return { state: 'new', delta: null, prev: null };
  const delta = prev - r.rank_in_form;
  return delta === 0 ? { state: 'same', delta: 0, prev } : { state: delta > 0 ? 'up' : 'down', delta, prev };
}
const moveArrow = (m: Move, lang: Lang): string => {
  if (m.state === 'none') return '—';
  if (m.state === 'new') return t(lang, 'rank.moveNew');
  if (m.state === 'same') return '–';
  return `${m.state === 'up' ? '▲' : '▼'}${Math.abs(m.delta ?? 0)}`;
};
const moveTitle = (m: Move, gran: string, base: string | null, lang: Lang): string => {
  if (m.state === 'none' || base == null) return '';
  const vs = t(lang, 'rank.moveVs', { date: base, days: gran === 'month' ? 30 : 7 });
  if (m.state === 'new') return `${vs} · ${t(lang, 'rank.moveNewTitle', { date: base })}`;
  if (m.state === 'same') return `${vs} · ${t(lang, 'rank.moveSameWord', { to: m.prev ?? '' })}`;
  const n = Math.abs(m.delta ?? 0), prev = m.prev ?? 0;
  return `${vs} · ${t(lang, m.state === 'up' ? 'rank.moveUpWord' : 'rank.moveDownWord', { n, from: prev, to: m.state === 'up' ? prev - n : prev + n })}`;
};
function columns(lang: Lang, bucket: string): Col[] {
  const num = (key: SortKey, label: string, get: (r: RankRow) => number | null, format: (r: RankRow) => string, bar?: boolean, show?: (rs: RankRow[]) => boolean): Col => ({ key, label, get, show: show ?? ((rs) => rs.some((r) => get(r) != null)), format, ...(bar ? { bar } : {}) });
  const text = (key: SortKey, label: string, show: (rs: RankRow[]) => boolean, format: (r: RankRow) => string): Col => ({ key, label, get: () => null, show, format, sortable: false });
  const score: Col = { key: 'score', label: t(lang, 'metric.score'), get: (r) => r.score, show: () => true, format: (r) => (r.score != null ? String(r.score) : '—'), bar: true };
  const installs = num('installs', t(lang, 'metric.installs'), (r) => r.metrics.installs, (r) => fmt(r.metrics.installs), true);
  const activity = num('activity', t(lang, 'metric.activityShort'), (r) => r.metrics.activity, (r) => (r.metrics.activity != null ? r.metrics.activity.toFixed(2) : '—'));
  const tokensCol = num('openrouter_tokens_month', t(lang, 'metric.openrouterTokens'), (r) => r.metrics.openrouter_tokens_month ?? null, (r) => fmt(r.metrics.openrouter_tokens_month), true);
  const d7 = num('installs_delta_7d', t(lang, 'metric.delta7dInstalls'), (r) => r.installs_delta_7d ?? null, (r) => fmtSigned(r.installs_delta_7d));
  const d30 = num('installs_delta_30d', t(lang, 'metric.delta30dInstalls'), (r) => r.installs_delta_30d ?? null, (r) => fmtSigned(r.installs_delta_30d));
  const release = num('last_release', t(lang, 'metric.release'), (r) => releaseTs(r.last_release), (r) => (r.last_release ? String(r.last_release).slice(0, 10) : '—'), undefined, (rs) => rs.some((r) => r.last_release != null));
  const license = text('license', t(lang, 'metric.license'), (rs) => rs.some((r) => r.license != null), (r) => r.license ?? '—');
  const level = text('data_level', t(lang, 'metric.level'), (rs) => rs.some((r) => !!r.data_level), (r) => (r.data_level ? String(r.data_level) : '—'));
  return bucket === 'closed' ? [score, installs, d7, d30, tokensCol, release, level] : [score, installs, d7, d30, activity, release, license];
}
export default function RankBoard(props: Props) {
  const { lang, meta } = props;
  const allRows = props.rows;
  const H = (p: string) => pathFor(lang, p);
  const [bucket, setBucket] = useState(props.bucket);
  const [form, setForm] = useState(props.form);
  const [gran, setGran] = useState(props.g);
  const [sortKey, setSortKey] = useState<SortKey>(defaultSortFor(props.g) as SortKey);
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [pins, setPins] = usePins();
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const tokens = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query]);
  const tieKey = (r: RankRow) => `${r.form}|${r.oss_bucket === 'closed' ? 'closed' : 'open'}|${r.rank_in_form}`;
  const tieKeys = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of allRows) { if (r.rank_in_form == null) continue; m.set(tieKey(r), (m.get(tieKey(r)) ?? 0) + 1); }
    return m;
  }, [allRows]);
  const isTie = (r: RankRow) => r.rank_in_form != null && (tieKeys.get(tieKey(r)) ?? 0) > 1;
  const BASE_COLS = useMemo(() => columns(lang, bucket), [lang, bucket]);
  const hasMoveBase = (gran === 'month' ? props.baseline30 : props.baseline7) != null;
  const moveCol: Col = useMemo(
    () => ({ key: 'move' as SortKey, label: t(lang, 'rank.move'), get: (r: RankRow) => moveOf(r, gran, hasMoveBase).delta, show: (rs: RankRow[]) => (gran === 'month' ? props.baseline30 : props.baseline7) != null && rs.some((r) => r.rank_in_form != null), format: (r: RankRow) => moveArrow(moveOf(r, gran, hasMoveBase), lang) }),
    [lang, gran, props.baseline7, props.baseline30, hasMoveBase],
  );
  const COLS = useMemo(() => [...BASE_COLS, moveCol], [BASE_COLS, moveCol]);
  const cols = useMemo(() => COLS.filter((c) => c.show(allRows)), [COLS, allRows]);
  const maxOf = useMemo(() => {
    const m: Partial<Record<SortKey, number>> = {};
    for (const c of COLS) { const vals = allRows.map((r) => c.get(r)).filter((v): v is number => v != null); if (vals.length) m[c.key] = Math.max(...vals.map(Math.abs)); }
    return m;
  }, [COLS, allRows]);
  const filtered = useMemo(() => {
    let list = allRows.filter(isListed);
    if (bucket === 'open') list = list.filter((r) => r.oss_bucket !== 'closed');
    if (bucket === 'closed') list = list.filter((r) => r.oss_bucket === 'closed');
    if (form !== 'all') list = list.filter((r) => r.form === form);
    if (tokens.length) list = list.filter((r) => tokens.every((tok) => `${r.name} ${r.slug} ${r.vendor ?? ''} ${formLabel('zh', r.form)} ${formLabel('en', r.form)}`.toLowerCase().includes(tok)));
    return list;
  }, [allRows, bucket, form, tokens, lang]);
  const groups = useMemo(() => {
    const col = COLS.find((c) => c.key === sortKey);
    return FOCUS_FORMS.map((f) => {
      const rows = filtered.filter((r) => r.form === f).sort((a, b) => {
        if (!col) return 0;
        const av = col.get(a), bv = col.get(b);
        if (av == null && bv == null) return 0;
        if (av == null) return 1;
        if (bv == null) return -1;
        return sortDir === 'desc' ? bv - av : av - bv;
      });
      return { form: f, rows };
    }).filter((g) => g.rows.length > 0);
  }, [COLS, filtered, sortKey, sortDir]);
  useEffect(() => {
    const url = H(rankUrl(bucket, form, gran));
    if (window.location.pathname !== url) window.history.replaceState(window.history.state, '', url);
    const title = bucket === 'open' ? t(lang, 'rank.titleOpen') : t(lang, 'rank.titleClosed');
    document.title = `${title} · AgentNews`;
    const h1 = document.getElementById('rank-title');
    if (h1) h1.textContent = title;
  }, [bucket, form, gran, lang]);
  const changeGran = (next: string) => { setGran(next); setSortKey(defaultSortFor(next) as SortKey); setSortDir('desc'); };
  const changeBucket = (next: string) => { setBucket(next); if (!columns(lang, next).some((c) => c.key === sortKey && c.sortable !== false)) { setSortKey(defaultSortFor(gran) as SortKey); setSortDir('desc'); } };
  const clickHeader = (key: SortKey) => { if (key === sortKey) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc')); else { setSortKey(key); setSortDir('desc'); } };
  const onPin = (slug: string, name: string) => {
    const wasPinned = pins.includes(slug);
    const next = togglePin(slug);
    setPins(next);
    if (!wasPinned) {
      const replaced = pins.length >= 3;
      toast(replaced ? t(lang, 'rank.pinReplaced', { name }) : t(lang, 'rank.pinned', { name, n: next.length }), next.length >= 2 ? { label: t(lang, 'rank.pinnedCta'), href: `${H('/compare/')}?${pinQuery(next)}` } : undefined);
    } else toast(t(lang, 'rank.unpinned', { name }));
  };
  const openRow = (e: Event, slug: string) => { const target = e.target as Element | null; if (target?.closest('a, button')) return; if (window.getSelection()?.toString()) return; visit(H(`/agent/${slug}/`)); };
  const baseDate = gran === 'month' ? props.baseline30 : props.baseline7;
  const moveBadge = (r: RankRow) => {
    const m = moveOf(r, gran, hasMoveBase);
    if (m.state === 'none') return null;
    const title = moveTitle(m, gran, baseDate, lang);
    const cls = m.state === 'up' ? 'mv-up' : m.state === 'down' ? 'mv-down' : m.state === 'same' ? 'mv-same' : 'mv-new';
    return <span class={`mv ${cls}`} title={title} role="img" aria-label={title}>{moveArrow(m, lang)}</span>;
  };
  const pinBtn = (r: RankRow, card: boolean) => {
    const on = pins.includes(r.slug);
    return <button type="button" class={`pin-btn${on ? ' is-pinned' : ''}`} aria-label={on ? t(lang, 'rank.unpin', { name: r.name }) : t(lang, 'rank.pin', { name: r.name })} aria-pressed={on} title={card ? undefined : t(lang, 'rank.pinTitle')} onClick={(e) => { if (card) e.preventDefault(); e.stopPropagation(); onPin(r.slug, r.name); }}>{on ? '✓' : '+'}</button>;
  };
  const rankedCount = groups.reduce((n, g) => n + g.rows.filter((r) => r.rank_in_form != null).length, 0);
  const hasDeltas = allRows.some((r) => r.delta_1d != null || r.delta_7d != null);
  const sortLabel = COLS.find((c) => c.key === sortKey)?.label ?? t(lang, 'metric.score');
  return (
    <div>
      <div class="rank-toolbar">
        <div class="row" style="gap:6px">
          <span class="eyebrow" style="font-size:10px">{t(lang, 'rank.owner')}</span>
          <div class="segmented" role="group" aria-label={t(lang, 'rank.owner')}>{['open', 'closed'].map((b) => <button key={b} type="button" aria-current={bucket === b ? 'page' : undefined} onClick={() => changeBucket(b)}>{bucketText(lang, b)}</button>)}</div>
        </div>
        <div class="row" style="gap:6px">
          <span class="eyebrow" style="font-size:10px">{t(lang, 'rank.gran')}</span>
          <div class="segmented" role="group" aria-label={t(lang, 'rank.gran')}>{GRANS_UI.map((gg) => <button key={gg} type="button" aria-current={gran === gg ? 'page' : undefined} onClick={() => changeGran(gg)}>{granLabel(lang, gg)}</button>)}</div>
        </div>
        <span class="rank-toolbar-count">{t(lang, 'rank.count', { n: filtered.length, forms: groups.length, ranked: rankedCount })}</span>
        <div class="rank-search">
          <SearchSvg size={13} />
          <input type="search" value={query} placeholder={t(lang, 'rank.searchPlaceholder')} aria-label={t(lang, 'rank.searchAria')} autocomplete="off" onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)} onKeyDown={(e) => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }} />
          {query && <button type="button" class="rank-search-clear" aria-label={t(lang, 'rank.clearSearch')} title={t(lang, 'rank.clearSearch')} onClick={() => setQuery('')}>×</button>}
          <span class="rank-search-count" aria-live="polite">{query ? (filtered.length === 1 ? t(lang, 'rank.matchOne') : t(lang, 'rank.matches', { n: filtered.length })) : ''}</span>
        </div>
      </div>
      <nav class="tabs" aria-label={t(lang, 'picker.form')}>
        {(['all', ...FOCUS_FORMS] as string[]).map((f) => <a key={f} class="tab" href={H(rankUrl(bucket, f, gran))} aria-current={form === f ? 'page' : undefined} onClick={(e) => { e.preventDefault(); setForm(f); }}>{f === 'all' ? t(lang, 'app.all') : formLabel(lang, f)}</a>)}
      </nav>
      {!hasDeltas && <p class="rank-hint">{t(lang, 'rank.hint')}</p>}
      {groups.length === 0 && query && (
        <div class="rank-empty-search" role="status">
          <h3 aria-level={2}>{t(lang, 'rank.noMatch', { q: query })}</h3>
          <p>{t(lang, 'rank.searchHint')}</p>
          <button type="button" class="btn btn-sm" onClick={() => setQuery('')}>{t(lang, 'rank.noMatchCta')}</button>
        </div>
      )}
      {groups.length === 0 && !query && (
        <div class="box rank-empty"><div class="box-body">
          <h3 style="margin-bottom:3px" aria-level={2}>{t(lang, 'rank.emptyTitle')}</h3>
          <p class="muted" style="font-size:12.5px">{form !== 'all' ? t(lang, 'rank.emptyForm', { form: formLabel(lang, form), bucket: bucket === 'open' ? bucketText(lang, 'open') : bucketText(lang, 'closed') }) : t(lang, 'rank.emptyBucket')}</p>
          <button type="button" class="btn" style="margin-top:10px" onClick={() => { setForm('all'); setBucket('open'); }}>{t(lang, 'rank.emptyCta')}</button>
        </div></div>
      )}
      <div class="stack">
        {groups.map((grp) => {
          const collapsible = form === 'all' && !query && grp.rows.length > 5;
          const isOpen = !collapsible || !!expanded[grp.form];
          const rows = isOpen ? grp.rows : grp.rows.slice(0, 5);
          return (
            <section class="box" key={grp.form}>
              <div class="box-header">
                <span class="row" style="gap:7px" role="heading" aria-level={2}>{formLabel(lang, grp.form)}<span class="counter">{grp.rows.filter((r) => r.rank_in_form != null).length}</span></span>
                <span style="font-weight:400;letter-spacing:0.04em">{t(lang, 'rank.sortBy', { label: sortLabel })} {sortDir === 'desc' ? '↓' : '↑'} · {t(lang, 'rank.sameForm')}</span>
              </div>
              <div class="table-wrap">
                <table class="rank-table" aria-label={formLabel(lang, grp.form)}>
                  <thead>
                    <tr>
                      <th class="pos" title={t(lang, 'rank.officialRank')} aria-label={t(lang, 'rank.officialRank')}>#</th>
                      <th>Agent</th>
                      {cols.map((c) => c.sortable === false ? <th key={c.key} class="num">{c.label}</th> : <th key={c.key} class="num sortable" aria-sort={sortKey === c.key ? (sortDir === 'desc' ? 'descending' : 'ascending') : 'none'}><button type="button" onClick={() => clickHeader(c.key)}>{c.label}<span class="sort-caret" aria-hidden="true">{sortKey === c.key ? (sortDir === 'desc' ? '▼' : '▲') : ''}</span></button></th>)}
                      <th style="width:2rem" aria-label={lang === 'en' ? 'Pin' : '钉选'}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.slug} class="rank-row" onClick={(e) => openRow(e, r.slug)}>
                        <td class="pos">{r.rank_in_form ?? '—'}{isTie(r) ? '=' : ''}{moveBadge(r)}</td>
                        <td><div class="agent-cell"><AgentIcon slug={r.slug} name={r.name} icon={meta[r.slug]?.icon} iconFallback={meta[r.slug]?.iconFallback} size={22} /><span class="tags"><a class="name" href={H(`/agent/${r.slug}/`)}>{highlight(r.name, tokens, 'q-hit')}</a><span class={`badge ${badgeClass(r.oss_bucket)}`}>{bucketText(lang, r.oss_bucket)}</span>{r.flags.map((f) => <span key={f} class="badge b-semi">{flagLabel(lang, f)}</span>)}</span></div></td>
                        {cols.map((c) => {
                          const v = c.get(r), max = maxOf[c.key] ?? 0, text = c.format(r);
                          return c.key === 'move' ? <td key={c.key} class="num">{moveBadge(r) ?? text}</td> : (
                            <td key={c.key} class="num">{c.bar && v != null && max > 0 ? <span class="micro"><span class="micro-track"><span class="micro-fill heat" style={`width:${Math.max(3, (Math.abs(v) / max) * 100).toFixed(1)}%`} /></span><span>{text}</span></span> : <span class={signedTone(text)}>{text}</span>}</td>
                          );
                        })}
                        <td>{pinBtn(r, false)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <ul class="rank-cards" aria-label={formLabel(lang, grp.form)}>
                {rows.map((r) => (
                  <li key={r.slug} class="rank-card">
                    <a class="rank-card-main" href={H(`/agent/${r.slug}/`)}>
                      <span class="pos">{r.rank_in_form ?? '—'}{isTie(r) ? '=' : ''}{moveBadge(r)}</span>
                      <AgentIcon slug={r.slug} name={r.name} icon={meta[r.slug]?.icon} iconFallback={meta[r.slug]?.iconFallback} size={28} />
                      <span class="rank-card-name"><span class="name">{highlight(r.name, tokens, 'q-hit')}</span><span class="tags"><span class={`badge ${badgeClass(r.oss_bucket)}`}>{bucketText(lang, r.oss_bucket)}</span>{r.flags.slice(0, 1).map((f) => <span key={f} class="badge b-semi">{flagLabel(lang, f)}</span>)}</span></span>
                      <span class="rank-card-score">{r.score != null ? r.score : '—'}</span>
                      {pinBtn(r, true)}
                    </a>
                    <div class="rank-card-stats">{cols.filter((c) => c.key !== 'score').map((c) => <span key={c.key}><em>{c.label}</em>{c.format(r)}</span>)}</div>
                  </li>
                ))}
              </ul>
              {collapsible && <button type="button" class="group-toggle" aria-expanded={isOpen} onClick={() => setExpanded((e) => ({ ...e, [grp.form]: !e[grp.form] }))}>{isOpen ? t(lang, 'rank.collapse') : t(lang, 'rank.showAll', { n: grp.rows.length })}<span aria-hidden="true">{isOpen ? '↑' : '↓'}</span></button>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
