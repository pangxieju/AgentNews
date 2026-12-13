import { useEffect, useMemo, useState } from 'preact/hooks';
import { bucketText, flagLabel, formLabel, granLabel, type Lang, pathFor, t } from '../i18n/dict';
import { visit } from '../lib/nav';
import { PIN_EVENT, readPins, togglePin } from '../lib/pins';
import { defaultSortFor, FOCUS_FORMS, fmt, fmtSigned, GRANS_UI, isListed, rankUrl } from '../lib/shared';
import AgentIcon from './AgentIcon';

export type RankRow = {
  slug: string;
  name: string;
  vendor: string | null;
  form: string;
  oss_bucket: string;
  score: number | null;
  rank_in_form: number | null;
  delta_1d: number | null;
  delta_7d: number | null;
  /** 排名变动基线（构建期从历史快照算出）：窗口前（约 7/30 天）的组内排名，无基线为 null */
  rank_prev_d7: number | null;
  rank_prev_d30: number | null;
  /** 近 7 天安装量增量（快照不足时由 npm/PyPI 历史回填） */
  installs_delta_7d?: number | null;
  /** 近 30 天安装量增量（同样口径） */
  installs_delta_30d?: number | null;
  growth_30d_pct: number | null;
  metrics: {
    stars: number | null;
    installs: number | null;
    activity: number | null;
    /** OpenRouter 月 token 用量（仅收录在该榜的 agent 有值） */
    openrouter_tokens_month?: number | null;
  };
  flags: string[];
  data_level: string;
  /** 最近发版时间（ISO 字符串，展示时截前 10 位） */
  last_release?: string | null;
  /** 许可证 id（来自 agents.yaml，缺失为 null） */
  license?: string | null;
};

export type IconMeta = { icon: string | null; iconFallback: string | null };

interface Props {
  rows: RankRow[];
  meta: Record<string, IconMeta>;
  bucket: string;
  form: string;
  g: string;
  lang: Lang;
  /** 周 / 月变动基线的实际快照日期（历史不足时为 null） */
  baseline7: string | null;
  baseline30: string | null;
}

type SortKey =
  | 'score'
  | 'installs'
  | 'activity'
  | 'openrouter_tokens_month'
  | 'last_release'
  | 'license'
  | 'data_level'
  | 'delta_1d'
  | 'delta_7d'
  | 'installs_delta_7d'
  | 'installs_delta_30d'
  | 'move';

type Col = {
  key: SortKey;
  label: string;
  /** 排序值（数值列同时用于条形宽度）；纯文本列返回 null */
  get: (r: RankRow) => number | null;
  show: (rows: RankRow[]) => boolean;
  format: (r: RankRow) => string;
  bar?: boolean;
  /** 默认 true；纯文本列设为 false，表头不渲染排序按钮 */
  sortable?: boolean;
};

/** 带符号的增量文本 → 上/下色值（只给 +/− 开头的数字上色，「—」不受影响） */
function signedTone(text: string): string | undefined {
  if (text.startsWith('+')) return 'up';
  if (text.startsWith('-')) return 'down';
  return undefined;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** 搜索命中高亮 */
function hit(text: string, tokens: string[]) {
  if (!tokens.length) return text;
  const re = new RegExp(`(${tokens.map(escapeRe).join('|')})`, 'ig');
  return text.split(re).map((part, i) =>
    tokens.includes(part.toLowerCase()) ? <mark key={i} class="q-hit">{part}</mark> : part,
  );
}

/** 发版时间 → 可比较的时间戳（缺失或非法为 null，排序时排最后） */
function releaseTs(v: string | null | undefined): number | null {
  if (!v) return null;
  const ts = Date.parse(v);
  return Number.isNaN(ts) ? null : ts;
}

/* ── 排名变动：跟随周/月粒度，基线来自构建期历史快照 ── */

type MoveState = 'up' | 'down' | 'same' | 'new' | 'none';
type Move = { state: MoveState; delta: number | null; prev: number | null };

/** delta = 基线排名 − 当前排名，正数 = 上升。无基线或无当前排名 → 'none'。 */
function moveOf(r: RankRow, gran: string, hasBase: boolean): Move {
  if (!hasBase || r.rank_in_form == null) return { state: 'none', delta: null, prev: null };
  const prev = gran === 'month' ? r.rank_prev_d30 : r.rank_prev_d7;
  if (prev == null) return { state: 'new', delta: null, prev: null };
  const delta = prev - r.rank_in_form;
  if (delta === 0) return { state: 'same', delta: 0, prev };
  return { state: delta > 0 ? 'up' : 'down', delta, prev };
}

function moveArrow(m: Move, lang: Lang): string {
  if (m.state === 'none') return '—';
  if (m.state === 'new') return t(lang, 'rank.moveNew');
  if (m.state === 'same') return '–';
  return `${m.state === 'up' ? '▲' : '▼'}${Math.abs(m.delta ?? 0)}`;
}

function moveTitle(m: Move, gran: string, base: string | null, lang: Lang): string {
  if (m.state === 'none' || base == null) return '';
  const days = gran === 'month' ? 30 : 7;
  const vs = t(lang, 'rank.moveVs', { date: base, days });
  if (m.state === 'new') return `${vs} · ${t(lang, 'rank.moveNewTitle', { date: base })}`;
  if (m.state === 'same') return `${vs} · ${t(lang, 'rank.moveSameWord', { to: m.prev ?? '' })}`;
  const n = Math.abs(m.delta ?? 0);
  return `${vs} · ${t(lang, m.state === 'up' ? 'rank.moveUpWord' : 'rank.moveDownWord', { n, from: m.prev ?? '', to: m.state === 'up' ? (m.prev ?? 0) - n : (m.prev ?? 0) + n })}`;
}

function columns(lang: Lang, bucket: string): Col[] {
  const score: Col = {
    key: 'score',
    label: t(lang, 'metric.score'),
    get: (r) => r.score,
    show: () => true,
    format: (r) => (r.score != null ? String(r.score) : '—'),
    bar: true,
  };
  const installs: Col = {
    key: 'installs',
    label: t(lang, 'metric.installs'),
    get: (r) => r.metrics.installs,
    show: (rs) => rs.some((r) => r.metrics.installs != null),
    format: (r) => fmt(r.metrics.installs),
    bar: true,
  };
  const activity: Col = {
    key: 'activity',
    label: t(lang, 'metric.activityShort'),
    get: (r) => r.metrics.activity,
    show: (rs) => rs.some((r) => r.metrics.activity != null),
    format: (r) => (r.metrics.activity != null ? r.metrics.activity.toFixed(2) : '—'),
  };
  const tokens: Col = {
    key: 'openrouter_tokens_month',
    label: t(lang, 'metric.openrouterTokens'),
    get: (r) => r.metrics.openrouter_tokens_month ?? null,
    show: (rs) => rs.some((r) => r.metrics.openrouter_tokens_month != null),
    format: (r) => fmt(r.metrics.openrouter_tokens_month),
    bar: true,
  };
  const deltaInstalls: Col = {
    key: 'installs_delta_7d',
    label: t(lang, 'metric.delta7dInstalls'),
    get: (r) => r.installs_delta_7d ?? null,
    show: (rs) => rs.some((r) => r.installs_delta_7d != null),
    format: (r) => fmtSigned(r.installs_delta_7d),
  };
  const deltaInstalls30: Col = {
    key: 'installs_delta_30d',
    label: t(lang, 'metric.delta30dInstalls'),
    get: (r) => r.installs_delta_30d ?? null,
    show: (rs) => rs.some((r) => r.installs_delta_30d != null),
    format: (r) => fmtSigned(r.installs_delta_30d),
  };
  const release: Col = {
    key: 'last_release',
    label: t(lang, 'metric.release'),
    get: (r) => releaseTs(r.last_release),
    show: (rs) => rs.some((r) => r.last_release != null),
    format: (r) => (r.last_release ? String(r.last_release).slice(0, 10) : '—'),
  };
  const license: Col = {
    key: 'license',
    label: t(lang, 'metric.license'),
    get: () => null,
    show: (rs) => rs.some((r) => r.license != null),
    format: (r) => r.license ?? '—',
    sortable: false,
  };
  const level: Col = {
    key: 'data_level',
    label: t(lang, 'metric.level'),
    get: () => null,
    show: (rs) => rs.some((r) => !!r.data_level),
    format: (r) => (r.data_level ? String(r.data_level) : '—'),
    sortable: false,
  };

  // 开闭源看不同指标：闭源看 OpenRouter 用量与数据置信度，开源看活跃度与许可证
  return bucket === 'closed'
    ? [score, installs, deltaInstalls, deltaInstalls30, tokens, release, level]
    : [score, installs, deltaInstalls, deltaInstalls30, activity, release, license];
}

export default function RankBoard(props: Props) {
  const { lang } = props;
  const allRows = props.rows;
  const H = (p: string) => pathFor(lang, p);

  const [bucket, setBucket] = useState(props.bucket);
  const [form, setForm] = useState(props.form);
  const [gran, setGran] = useState(props.g);
  const [sortKey, setSortKey] = useState<SortKey>(defaultSortFor(props.g) as SortKey);
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [pins, setPins] = useState<string[]>([]);
  const [query, setQuery] = useState('');
  /** 全部形态视图默认每组只展开前 5 行，避免一屏滚不到底 */
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const tokens = useMemo(() => query.trim().toLowerCase().split(/\s+/).filter(Boolean), [query]);

  // 并列名次：同 form × 同开闭源、同 rank_in_form 的条目 > 1 → 显示「=」，不制造假名次
  const tieKeys = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of allRows) {
      if (r.rank_in_form == null) continue;
      const k = `${r.form}|${r.oss_bucket === 'closed' ? 'closed' : 'open'}|${r.rank_in_form}`;
      m.set(k, (m.get(k) ?? 0) + 1);
    }
    return m;
  }, [allRows]);
  const isTie = (r: RankRow) =>
    r.rank_in_form != null &&
    (tieKeys.get(`${r.form}|${r.oss_bucket === 'closed' ? 'closed' : 'open'}|${r.rank_in_form}`) ?? 0) > 1;

  // 列随 bucket 变化（开源/闭源指标不同）
  const BASE_COLS = useMemo(() => columns(lang, bucket), [lang, bucket]);
  // 排名变动列：跟随周/月口径，基线日期来自构建期快照（历史不足时不展示）
  const hasMoveBase = (gran === 'month' ? props.baseline30 : props.baseline7) != null;
  const moveCol: Col = useMemo(
    () => ({
      key: 'move' as SortKey,
      label: t(lang, 'rank.move'),
      get: (r: RankRow) => moveOf(r, gran, hasMoveBase).delta,
      show: (rs: RankRow[]) =>
        (gran === 'month' ? props.baseline30 : props.baseline7) != null && rs.some((r) => r.rank_in_form != null),
      format: (r: RankRow) => moveArrow(moveOf(r, gran, hasMoveBase), lang),
    }),
    [lang, gran, props.baseline7, props.baseline30, hasMoveBase],
  );
  const COLS = useMemo(() => [...BASE_COLS, moveCol], [BASE_COLS, moveCol]);

  useEffect(() => {
    setPins(readPins());
    const onPins = (e: Event) => setPins((e as CustomEvent<string[]>).detail ?? readPins());
    window.addEventListener(PIN_EVENT, onPins);
    return () => window.removeEventListener(PIN_EVENT, onPins);
  }, []);

  const cols = useMemo(() => COLS.filter((c) => c.show(allRows)), [COLS, allRows]);

  const maxOf = useMemo(() => {
    const m: Partial<Record<SortKey, number>> = {};
    for (const c of COLS) {
      const vals = allRows.map((r) => c.get(r)).filter((v): v is number => v != null);
      if (vals.length) m[c.key] = Math.max(...vals.map(Math.abs));
    }
    return m;
  }, [COLS, allRows]);

  const filtered = useMemo(() => {
    let list = allRows.filter(isListed);
    if (bucket === 'open') list = list.filter((r) => r.oss_bucket !== 'closed');
    if (bucket === 'closed') list = list.filter((r) => r.oss_bucket === 'closed');
    if (form !== 'all') list = list.filter((r) => r.form === form);
    if (tokens.length) {
      list = list.filter((r) => {
        const form = `${formLabel('zh', r.form)} ${formLabel('en', r.form)}`;
        const hay = `${r.name} ${r.slug} ${r.vendor ?? ''} ${form}`.toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      });
    }
    return list;
  }, [allRows, bucket, form, tokens, lang]);

  const groups = useMemo(() => {
    const col = COLS.find((c) => c.key === sortKey);
    return FOCUS_FORMS.map((f) => {
      const rows = filtered
        .filter((r) => r.form === f)
        .sort((a, b) => {
          if (!col) return 0;
          const av = col.get(a);
          const bv = col.get(b);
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

  const changeGran = (next: string) => {
    setGran(next);
    setSortKey(defaultSortFor(next) as SortKey);
    setSortDir('desc');
  };

  const changeBucket = (next: string) => {
    setBucket(next);
    // 新 bucket 没有当前排序列时回到默认排序
    if (!columns(lang, next).some((c) => c.key === sortKey && c.sortable !== false)) {
      setSortKey(defaultSortFor(gran) as SortKey);
      setSortDir('desc');
    }
  };

  const clickHeader = (key: SortKey) => {
    if (key === sortKey) setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    else {
      setSortKey(key);
      setSortDir('desc');
    }
  };

  /** 钉选即反馈：toast 里带「去对比」，不打断当前浏览 */
  const onPin = (slug: string, name: string) => {
    const wasPinned = pins.includes(slug);
    const next = togglePin(slug);
    setPins(next);
    const toast = (window as unknown as {
      anToast?: (message: string, action?: { label: string; href: string }) => void;
    }).anToast;
    if (!toast) return;
    if (wasPinned) {
      toast(t(lang, 'rank.unpinned', { name }));
      return;
    }
    const qs = next.map((s, i) => `${['a', 'b', 'c'][i]}=${s}`).join('&');
    const replaced = pins.length >= 3;
    toast(
      replaced ? t(lang, 'rank.pinReplaced', { name }) : t(lang, 'rank.pinned', { name, n: next.length }),
      next.length >= 2 ? { label: t(lang, 'rank.pinnedCta'), href: `${H('/compare/')}?${qs}` } : undefined,
    );
  };

  /** 整行可点：只拦截空白区域，名称链接 / 钉选按钮保持原生行为 */
  const openRow = (e: Event, slug: string) => {
    const target = e.target as Element | null;
    if (target?.closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    visit(H(`/agent/${slug}/`));
  };

  /** 排名变动徽标（# 与「变动」列共用）；无基线或不参与排名时返回 null */
  const baseDate = gran === 'month' ? props.baseline30 : props.baseline7;
  const moveBadge = (r: RankRow) => {
    const m = moveOf(r, gran, hasMoveBase);
    if (m.state === 'none') return null;
    const title = moveTitle(m, gran, baseDate, lang);
    const cls = m.state === 'up' ? 'mv-up' : m.state === 'down' ? 'mv-down' : m.state === 'same' ? 'mv-same' : 'mv-new';
    return (
      <span class={`mv ${cls}`} title={title}>
        {moveArrow(m, lang)}
      </span>
    );
  };

  const rankedCount = groups.reduce((n, g) => n + g.rows.filter((r) => r.rank_in_form != null).length, 0);
  const hasDeltas = allRows.some((r) => r.delta_1d != null || r.delta_7d != null);
  const sortLabel = COLS.find((c) => c.key === sortKey)?.label ?? t(lang, 'metric.score');

  return (
    <div>
      <div class="rank-toolbar">
        <div class="row" style="gap:6px">
          <span class="eyebrow" style="font-size:10px">{t(lang, 'rank.owner')}</span>
          <div class="segmented" role="group" aria-label={t(lang, 'rank.owner')}>
            {['open', 'closed'].map((b) => (
              <button key={b} type="button" aria-current={bucket === b ? 'page' : undefined} onClick={() => changeBucket(b)}>
                {bucketText(lang, b)}
              </button>
            ))}
          </div>
        </div>
        <div class="row" style="gap:6px">
          <span class="eyebrow" style="font-size:10px">{t(lang, 'rank.gran')}</span>
          <div class="segmented" role="group" aria-label={t(lang, 'rank.gran')}>
            {GRANS_UI.map((gg) => (
              <button key={gg} type="button" aria-current={gran === gg ? 'page' : undefined} onClick={() => changeGran(gg)}>
                {granLabel(lang, gg)}
              </button>
            ))}
          </div>
        </div>
        <span class="rank-toolbar-count">
          {t(lang, 'rank.count', { n: filtered.length, forms: groups.length, ranked: rankedCount })}
        </span>
        <div class="rank-search">
          <svg width="13" height="13" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M10.68 11.74a6 6 0 0 1-7.922-8.982 6 6 0 0 1 8.982 7.922l3.04 3.04a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215ZM11.5 7a4.499 4.499 0 1 0-8.997 0A4.499 4.499 0 0 0 11.5 7Z" />
          </svg>
          <input
            type="search"
            value={query}
            placeholder={t(lang, 'rank.searchPlaceholder')}
            aria-label={t(lang, 'rank.searchAria')}
            autocomplete="off"
            onInput={(e) => setQuery((e.currentTarget as HTMLInputElement).value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.preventDefault();
                setQuery('');
              }
            }}
          />
          {query && (
            <button
              type="button"
              class="rank-search-clear"
              aria-label={t(lang, 'rank.clearSearch')}
              title={t(lang, 'rank.clearSearch')}
              onClick={() => setQuery('')}
            >
              ×
            </button>
          )}
          <span class="rank-search-count" aria-live="polite">
            {query
              ? filtered.length === 1
                ? t(lang, 'rank.matchOne')
                : t(lang, 'rank.matches', { n: filtered.length })
              : ''}
          </span>
        </div>
      </div>

      <nav class="tabs" aria-label={t(lang, 'picker.form')}>
        {(['all', ...FOCUS_FORMS] as string[]).map((f) => (
          <a
            key={f}
            class="tab"
            href={H(rankUrl(bucket, f, gran))}
            aria-current={form === f ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              setForm(f);
            }}
          >
            {f === 'all' ? t(lang, 'app.all') : formLabel(lang, f)}
          </a>
        ))}
      </nav>

      {!hasDeltas && <p class="rank-hint">{t(lang, 'rank.hint')}</p>}

      {groups.length === 0 && query && (
        <div class="rank-empty-search" role="status">
          <h3>{t(lang, 'rank.noMatch', { q: query })}</h3>
          <p>{t(lang, 'rank.searchHint')}</p>
          <button type="button" class="btn btn-sm" onClick={() => setQuery('')}>
            {t(lang, 'rank.noMatchCta')}
          </button>
        </div>
      )}

      {groups.length === 0 && !query && (
        <div class="box rank-empty">
          <div class="box-body">
            <h3 style="margin-bottom:3px">{t(lang, 'rank.emptyTitle')}</h3>
            <p class="muted" style="font-size:12.5px">
              {form !== 'all'
                ? t(lang, 'rank.emptyForm', {
                    form: formLabel(lang, form),
                    bucket: bucket === 'open' ? bucketText(lang, 'open') : bucketText(lang, 'closed'),
                  })
                : t(lang, 'rank.emptyBucket')}
            </p>
            <button type="button" class="btn" style="margin-top:10px" onClick={() => { setForm('all'); setBucket('open'); }}>
              {t(lang, 'rank.emptyCta')}
            </button>
          </div>
        </div>
      )}

      <div class="stack">
        {groups.map((grp) => {
          const collapsible = form === 'all' && !query && grp.rows.length > 5;
          const isOpen = !collapsible || !!expanded[grp.form];
          const rows = isOpen ? grp.rows : grp.rows.slice(0, 5);
          return (
          <section class="box" key={grp.form}>
            <div class="box-header">
              <span class="row" style="gap:7px">
                {formLabel(lang, grp.form)}
                <span class="counter">{grp.rows.filter((r) => r.rank_in_form != null).length}</span>
              </span>
              <span style="font-weight:400;letter-spacing:0.04em">
                {t(lang, 'rank.sortBy', { label: sortLabel })} {sortDir === 'desc' ? '↓' : '↑'} · {t(lang, 'rank.sameForm')}
              </span>
            </div>

            <div class="table-wrap">
              <table class="rank-table">
                <thead>
                  <tr>
                    <th class="pos" title={t(lang, 'rank.officialRank')}>#</th>
                    <th>Agent</th>
                    {cols.map((c) =>
                      c.sortable === false ? (
                        <th key={c.key} class="num">{c.label}</th>
                      ) : (
                        <th
                          key={c.key}
                          class="num sortable"
                          aria-sort={sortKey === c.key ? (sortDir === 'desc' ? 'descending' : 'ascending') : 'none'}
                        >
                          <button type="button" onClick={() => clickHeader(c.key)}>
                            {c.label}
                            <span class="sort-caret" aria-hidden="true">
                              {sortKey === c.key ? (sortDir === 'desc' ? '▼' : '▲') : ''}
                            </span>
                          </button>
                        </th>
                      ),
                    )}
                    <th style="width:2rem" aria-label="pin"></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.slug} class="rank-row" onClick={(e) => openRow(e, r.slug)}>
                      <td class="pos">{r.rank_in_form ?? '—'}{isTie(r) ? '=' : ''}{moveBadge(r)}</td>
                      <td>
                        <div class="agent-cell">
                          <AgentIcon
                            slug={r.slug}
                            name={r.name}
                            icon={props.meta[r.slug]?.icon}
                            iconFallback={props.meta[r.slug]?.iconFallback}
                            size={22}
                          />
                          <span class="tags">
                            <a class="name" href={H(`/agent/${r.slug}/`)}>{hit(r.name, tokens)}</a>
                            <span class={`badge ${r.oss_bucket === 'open' ? 'b-open' : r.oss_bucket === 'semi' ? 'b-semi' : 'b-closed'}`}>
                              {bucketText(lang, r.oss_bucket)}
                            </span>
                            {r.flags.map((f) => (
                              <span key={f} class="badge b-semi">{flagLabel(lang, f)}</span>
                            ))}
                          </span>
                        </div>
                      </td>
                      {cols.map((c) => {
                        const v = c.get(r);
                        const max = maxOf[c.key] ?? 0;
                        return c.key === 'move' ? (
                          <td key={c.key} class="num">{moveBadge(r) ?? c.format(r)}</td>
                        ) : (
                        <td key={c.key} class="num">
                          {c.bar && v != null && max > 0 ? (
                            <span class="micro">
                              <span class="micro-track">
                                <span class="micro-fill heat" style={`width:${Math.max(3, (Math.abs(v) / max) * 100).toFixed(1)}%`} />
                              </span>
                              <span>{c.format(r)}</span>
                            </span>
                          ) : (
                            <span class={signedTone(c.format(r))}>{c.format(r)}</span>
                          )}
                        </td>
                        );
                      })}
                      <td>
                        <button
                          type="button"
                          class={`pin-btn${pins.includes(r.slug) ? ' is-pinned' : ''}`}
                          aria-label={
                            pins.includes(r.slug)
                              ? t(lang, 'rank.unpin', { name: r.name })
                              : t(lang, 'rank.pin', { name: r.name })
                          }
                          aria-pressed={pins.includes(r.slug)}
                          title={t(lang, 'rank.pinTitle')}
                          onClick={(e) => {
                            e.stopPropagation();
                            onPin(r.slug, r.name);
                          }}
                        >
                          {pins.includes(r.slug) ? '✓' : '+'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul class="rank-cards">
              {rows.map((r) => (
                <li key={r.slug} class="rank-card">
                  <a class="rank-card-main" href={H(`/agent/${r.slug}/`)}>
                    <span class="pos">{r.rank_in_form ?? '—'}{isTie(r) ? '=' : ''}{moveBadge(r)}</span>
                    <AgentIcon
                      slug={r.slug}
                      name={r.name}
                      icon={props.meta[r.slug]?.icon}
                      iconFallback={props.meta[r.slug]?.iconFallback}
                      size={28}
                    />
                    <span class="rank-card-name">
                      <span class="name">{hit(r.name, tokens)}</span>
                      <span class="tags">
                        <span class={`badge ${r.oss_bucket === 'open' ? 'b-open' : r.oss_bucket === 'semi' ? 'b-semi' : 'b-closed'}`}>
                          {bucketText(lang, r.oss_bucket)}
                        </span>
                        {r.flags.slice(0, 1).map((f) => (
                          <span key={f} class="badge b-semi">{flagLabel(lang, f)}</span>
                        ))}
                      </span>
                    </span>
                    <span class="rank-card-score">{r.score != null ? r.score : '—'}</span>
                    <button
                      type="button"
                      class={`pin-btn${pins.includes(r.slug) ? ' is-pinned' : ''}`}
                      aria-label={t(lang, 'rank.pin', { name: r.name })}
                      aria-pressed={pins.includes(r.slug)}
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onPin(r.slug, r.name);
                      }}
                    >
                      {pins.includes(r.slug) ? '✓' : '+'}
                    </button>
                  </a>
                  <div class="rank-card-stats">
                    {cols
                      .filter((c) => c.key !== 'score')
                      .map((c) => (
                        <span key={c.key}>
                          <em>{c.label}</em>
                          {c.format(r)}
                        </span>
                      ))}
                  </div>
                </li>
              ))}
            </ul>

            {collapsible && (
              <button
                type="button"
                class="group-toggle"
                aria-expanded={isOpen}
                onClick={() => setExpanded((e) => ({ ...e, [grp.form]: !e[grp.form] }))}
              >
                {isOpen ? t(lang, 'rank.collapse') : t(lang, 'rank.showAll', { n: grp.rows.length })}
                <span aria-hidden="true">{isOpen ? '↑' : '↓'}</span>
              </button>
            )}
          </section>
          );
        })}
      </div>
    </div>
  );
}