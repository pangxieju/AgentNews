import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { bucketText, formLabel, type Lang, pathFor, t } from '../i18n/dict';
import { FOCUS_FORMS, fmt, fmtPct } from '../lib/shared';
import AgentIcon from './AgentIcon';
import { anTrack, SearchSvg, SLOT_KEYS } from './ui';
export type CompareItem = {
  slug: string; name: string; vendor: string | null; form: string; oss_bucket: string; score: number | null; rank_in_form: number | null; stars: number | null; forks: number | null; contributors: number | null; installs: number | null; activity: number | null; growth_30d_pct: number | null;
  license: string | null; last_release: string | null; version: string | null; version_at: string | null; data_level: string; icon: string | null; iconFallback: string | null; plan: { free: string; price_monthly: number | null; price_note: string | null; self_host: string; confidence: string; source_url: string | null; checked_at: string | null } | null;
};
interface Props { items: CompareItem[]; lang: Lang; initial?: string[] }
type NumRow = { kind: 'num'; key: string; label: string; get: (i: CompareItem) => number | null; better: 'high' | 'low'; fmt: (n: number) => string };
type TextRow = { kind: 'text'; key: string; label: string; get: (i: CompareItem) => string };
type Row = NumRow | TextRow;
const numRow = (key: string, label: string, get: (i: CompareItem) => number | null, better: 'high' | 'low', fmt: (n: number) => string): NumRow => ({ kind: 'num', key, label, get, better, fmt });
const textRow = (key: string, label: string, get: (i: CompareItem) => string): TextRow => ({ kind: 'text', key, label, get });
function rows(lang: Lang): Row[] {
  const en = lang === 'en'; return [
    numRow('score', t(lang, 'metric.score'), (i) => i.score, 'high', (n) => String(n)),
    numRow('rank', t(lang, 'metric.rank'), (i) => i.rank_in_form, 'low', (n) => `#${n}`),
    numRow('stars', t(lang, 'metric.stars'), (i) => i.stars, 'high', (n) => fmt(n)),
    numRow('forks', t(lang, 'metric.forks'), (i) => i.forks, 'high', (n) => fmt(n)),
    numRow('contributors', t(lang, 'metric.contributors'), (i) => i.contributors, 'high', (n) => fmt(n)),
    numRow('installs', t(lang, 'metric.installs'), (i) => i.installs, 'high', (n) => fmt(n)),
    numRow('activity', t(lang, 'metric.activity'), (i) => i.activity, 'high', (n) => n.toFixed(2)),
    numRow('growth', t(lang, 'metric.growth30d'), (i) => i.growth_30d_pct, 'high', (n) => fmtPct(n)),
    textRow('level', t(lang, 'metric.level'), (i) => i.data_level),
    textRow('bucket', t(lang, 'metric.bucket'), (i) => bucketText(lang, i.oss_bucket)),
    textRow('license', t(lang, 'metric.license'), (i) => i.license ?? '—'),
    textRow('free', en ? 'Free tier' : '免费版', (i) => ({ yes: en ? 'Yes' : '有', limited: en ? 'Limited' : '有限', no: en ? 'No' : '无', unknown: '—' })[i.plan?.free ?? 'unknown'] ?? '—'),
    textRow('price', en ? 'Starts at' : '起步价', (i) => { const p = i.plan; if (!p) return '—'; if (p.confidence !== 'verified' || p.price_monthly == null) return en ? 'Unverified' : '未核验'; return p.price_monthly === 0 ? (en ? '$0 (self-host)' : '$0（自托管）') : `$${p.price_monthly}/mo`; }),
    textRow('selfhost', en ? 'Self-host' : '自托管', (i) => ({ yes: en ? 'Yes' : '可', partial: en ? 'Partial' : '部分', no: en ? 'No' : '不可', unknown: '—' })[i.plan?.self_host ?? 'unknown'] ?? '—'),
    textRow('release', t(lang, 'metric.release'), (i) => (i.last_release ? i.last_release.slice(0, 10) : '—')),
    textRow('version', t(lang, 'metric.version'), (i) => (i.version ? (i.version_at ? `${i.version} · ${i.version_at.slice(0, 10)}` : i.version) : '—')),
  ]; }
function blank(row: Row, item: CompareItem): boolean {
  if (row.kind === 'num') { const v = row.get(item); return v == null || Number.isNaN(v); }
  const s = (row.get(item) ?? '').trim(); return s === '' || s === '—';
}
export default function CompareBoard({ items, lang, initial }: Props) {
  const [slots, setSlots] = useState<string[]>(() => { const seed = initial ?? []; return SLOT_KEYS.map((_, i) => seed[i] ?? ''); });
  const [openIdx, setOpenIdx] = useState<number | null>(null);
  const [comboQ, setComboQ] = useState('');
  const [comboActive, setComboActive] = useState(0);
  const [copied, setCopied] = useState(false);
  const comboInputRef = useRef<HTMLInputElement>(null);
  const H = (p: string) => pathFor(lang, p);
  const table = rows(lang);
  useEffect(() => {
    const p = new URLSearchParams(window.location.search), seen = new Set<string>();
    const fromUrl = SLOT_KEYS.map((k) => { const v = p.get(k) ?? ''; if (!v || seen.has(v)) return ''; seen.add(v); return v; });
    if (fromUrl.some(Boolean)) setSlots(fromUrl);
  }, []);
  useEffect(() => {
    const p = new URLSearchParams();
    slots.forEach((s, i) => { const key = SLOT_KEYS[i]; if (s && key) p.set(key, s); });
    const qs = p.toString(), url = `${window.location.pathname}${qs ? `?${qs}` : ''}`;
    if (url !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, '', url);
  }, [slots]);
  const bySlug = useMemo(() => new Map(items.map((i) => [i.slug, i])), [items]);
  const picked = slots.map((s) => (s ? bySlug.get(s) ?? null : null));
  const active = picked.filter((x): x is CompareItem => x != null);
  const forms = new Set(active.map((x) => x.form));
  const mixedForms = forms.size > 1;
  const guideForm = forms.size === 1 && active[0] ? active[0].form : FOCUS_FORMS[0];
  const mixedNamespaces = new Set(active.map((i) => (i.oss_bucket === 'closed' ? 'closed' : 'open'))).size > 1;
  const tracked = useRef<Set<string>>(new Set());
  const activeKey = active.map((x) => x.slug).sort().join(',');
  useEffect(() => {
    if (active.length < 2 || tracked.current.has(activeKey)) return;
    tracked.current.add(activeKey);
    anTrack()?.('compare', { a: activeKey });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey]);
  const setSlot = (idx: number, slug: string) => setSlots((prev) => prev.map((v, i) => (i === idx ? slug : v)));
  const copyShare = () => {
    const aT = anTrack();
    const done = () => { setCopied(true); setTimeout(() => setCopied(false), 1600); aT?.('share', { a: activeKey }); };
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(window.location.href).then(done).catch(() => {});
  };
  const comboOptions = useMemo(() => {
    const needle = comboQ.trim().toLowerCase();
    return items.filter((i) => !needle || `${i.name} ${i.slug} ${i.vendor ?? ''} ${formLabel(lang, i.form)}`.toLowerCase().includes(needle)).sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  }, [items, comboQ, lang]);
  useEffect(() => { if (openIdx != null) comboInputRef.current?.focus(); }, [openIdx]);
  useEffect(() => {
    if (openIdx == null) return;
    const onDown = (e: MouseEvent) => { if (!(e.target as Element | null)?.closest?.('.cmp-combo')) setOpenIdx(null); };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [openIdx]);
  useEffect(() => { if (openIdx != null) document.getElementById(`cmp-opt-${openIdx}-${comboActive}`)?.scrollIntoView({ block: 'nearest' }); }, [openIdx, comboActive, comboQ]);
  const openCombo = (idx: number) => { if (openIdx === idx) { setOpenIdx(null); return; } setOpenIdx(idx); setComboQ(''); setComboActive(0); };
  const chooseCombo = (idx: number, slug: string) => { setSlot(idx, slug); setOpenIdx(null); document.getElementById(`cmp-btn-${idx}`)?.focus(); };
  const preset = (form: string) => {
    const openList = items.filter((i) => i.form === form && i.oss_bucket !== 'closed' && i.score != null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const pool = openList.length >= 2 ? openList : items.filter((i) => i.form === form && i.score != null).sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const top = pool.slice(0, 2).map((i) => i.slug); setSlots(SLOT_KEYS.map((_, i) => top[i] ?? ''));
  };
  const visibleRows = table.filter((row) => active.some((i) => !blank(row, i)));
  const best = (row: NumRow): Set<string> => {
    if (mixedNamespaces && (row.key === 'score' || row.key === 'rank')) return new Set();
    const vals = active.map((i) => ({ slug: i.slug, v: row.get(i) })).filter((x): x is { slug: string; v: number } => x.v != null);
    if (vals.length < 2) return new Set();
    const target = row.better === 'high' ? Math.max(...vals.map((x) => x.v)) : Math.min(...vals.map((x) => x.v));
    const winners = vals.filter((x) => x.v === target);
    return winners.length === vals.length ? new Set() : new Set(winners.map((x) => x.slug));
  };
  const verdict = (() => {
    if (active.length < 2) return [] as { label: string; value: string }[];
    const out: { label: string; value: string }[] = [];
    const criteria = [
      ...(mixedForms || mixedNamespaces ? [] : [{ key: 'score', label: t(lang, 'compare.vScore'), get: (i: CompareItem) => i.score, better: 'high' as const, fmt: (n: number) => String(n) }]),
      { key: 'installs', label: t(lang, 'compare.vInstalls'), get: (i: CompareItem) => i.installs, better: 'high' as const, fmt: (n: number) => fmt(n) },
      { key: 'growth', label: t(lang, 'compare.vGrowth'), get: (i: CompareItem) => i.growth_30d_pct, better: 'high' as const, fmt: (n: number) => fmtPct(n) },
      { key: 'price', label: t(lang, 'compare.vPrice'), get: (i: CompareItem) => (i.plan?.confidence === 'verified' ? i.plan.price_monthly : null), better: 'low' as const, fmt: (n: number) => `$${n}/mo` },
    ];
    for (const c of criteria) {
      const vals = active.map((i) => ({ i, v: c.get(i) })).filter((x): x is { i: CompareItem; v: number } => x.v != null);
      if (vals.length < 2 || new Set(vals.map((x) => x.v)).size < 2) continue;
      const target = c.better === 'high' ? Math.max(...vals.map((x) => x.v)) : Math.min(...vals.map((x) => x.v));
      const names = vals.filter((x) => x.v === target).map((x) => x.i.name);
      out.push({ label: c.label, value: `${names.join(' / ')} · ${c.fmt(target)}` });
    }
    return out;
  })();
  return (
    <div>
      <div class="cmp-pickers">
        {slots.map((slug, idx) => {
          const selected = slug ? bySlug.get(slug) ?? null : null, isOpen = openIdx === idx;
          const disabled = (candidate: string) => slots.some((s, si) => si !== idx && s === candidate);
          const move = (dir: 1 | -1) => {
            if (!comboOptions.length) return;
            let i = comboActive;
            for (let step = 0; step < comboOptions.length; step += 1) { i = (i + dir + comboOptions.length) % comboOptions.length; const candidate = comboOptions[i]; if (candidate && !disabled(candidate.slug)) { setComboActive(i); return; } }
            setComboActive(i);
          };
          const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.preventDefault(); setOpenIdx(null); document.getElementById(`cmp-btn-${idx}`)?.focus(); }
            else if (e.key === 'Tab') setOpenIdx(null);
            else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
            else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
            else if (e.key === 'Enter') { const candidate = comboOptions[comboActive]; if (!candidate) return; e.preventDefault(); if (!disabled(candidate.slug)) chooseCombo(idx, candidate.slug); }
          };
          const btnLabel = t(lang, 'compare.openAria', { n: idx + 1 });
          return (
            <div key={SLOT_KEYS[idx]} class="cmp-pick"><span class="cmp-pick-label">{String.fromCharCode(65 + idx)}<i>{idx === 0 ? t(lang, 'compare.required') : t(lang, 'compare.optional')}</i></span>
              <div class="cmp-combo">
                <button type="button" id={`cmp-btn-${idx}`} class={`cmp-combo-btn${selected ? ' is-filled' : ''}`} aria-haspopup="listbox" aria-expanded={isOpen} aria-controls={isOpen ? `cmp-list-${idx}` : undefined} aria-label={selected ? `${btnLabel}: ${selected.name}` : btnLabel} onClick={() => openCombo(idx)}>
                  {selected ? <><AgentIcon slug={selected.slug} name={selected.name} icon={selected.icon} iconFallback={selected.iconFallback} size={22} /><span class="cmp-combo-name">{selected.name}</span></> : <span class="placeholder">{t(lang, 'compare.pickPlaceholder')}</span>}{!selected && <span class="cmp-combo-caret" aria-hidden="true">▾</span>}
                </button>
                {selected && <button type="button" class="cmp-combo-x" aria-label={`${t(lang, 'compare.clearPick')} ${selected.name}`} title={t(lang, 'compare.clearPick')} onClick={() => { setSlot(idx, ''); setOpenIdx(null); document.getElementById(`cmp-btn-${idx}`)?.focus(); }}>×</button>}
                {isOpen && <div class="cmp-combo-pop">
                  <div class="cmp-combo-search">
                    <SearchSvg size={13} />
                    <input ref={comboInputRef} type="text" value={comboQ} placeholder={t(lang, 'compare.searchPlaceholder')} aria-label={t(lang, 'compare.searchPlaceholder')} role="combobox" aria-expanded="true" aria-controls={`cmp-list-${idx}`} aria-activedescendant={comboOptions[comboActive] ? `cmp-opt-${idx}-${comboActive}` : undefined} autocomplete="off" onInput={(e) => { setComboQ((e.currentTarget as HTMLInputElement).value); setComboActive(0); }} onKeyDown={(e) => onKey(e as unknown as KeyboardEvent)} />
                  </div>
                  <div class="cmp-combo-list" id={`cmp-list-${idx}`} role="listbox" aria-label={t(lang, 'compare.listAria')}>
                    {comboOptions.map((i, oi) => {
                      const isDisabled = disabled(i.slug);
                      return (
                        // biome-ignore lint/a11y/useFocusableInteractive: focus stays in the combobox search input
                        // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard handled by the combobox search input
                        <div key={i.slug} id={`cmp-opt-${idx}-${oi}`} role="option" aria-selected={selected?.slug === i.slug} aria-disabled={isDisabled} class={`cmp-combo-opt${oi === comboActive ? ' is-active' : ''}`} onMouseMove={() => setComboActive(oi)} onMouseDown={(e) => e.preventDefault()} onClick={() => { if (!isDisabled) chooseCombo(idx, i.slug); }}><AgentIcon slug={i.slug} name={i.name} icon={i.icon} iconFallback={i.iconFallback} size={22} /><span class="cmp-combo-main"><span class="cmp-combo-name">{i.name}</span><span class="cmp-combo-meta">{formLabel(lang, i.form)}{i.vendor ? ` · ${i.vendor}` : ''}{isDisabled ? ` · ${t(lang, 'compare.alreadyPicked')}` : ''}</span></span><span class="cmp-combo-score">{i.score ?? '—'}</span></div>
                      );
                    })}
                    {comboOptions.length === 0 && <div class="cmp-combo-empty">{t(lang, 'compare.noMatch')}</div>}
                  </div>
                  <div class="cmp-combo-foot">{t(lang, 'search.hint')}</div>
                </div>}
              </div>
            </div>
          );
        })}
      </div>
      <div class="cmp-presets">
        <span>{t(lang, 'compare.quick')}</span>
        {FOCUS_FORMS.map((f) => <button key={f} type="button" class="chip" onClick={() => preset(f)}>{t(lang, 'compare.preset', { form: formLabel(lang, f) })}</button>)}
      </div>
      {mixedForms && <div class="notice" style="margin:16px 0"><strong>{t(lang, 'compare.mixedTitle')}</strong> {t(lang, 'compare.mixed')}</div>}
      {mixedNamespaces && <div class="notice" style="margin:16px 0"><strong>{t(lang, 'compare.mixedNsTitle')}</strong> {t(lang, 'compare.mixedNs')}</div>}
      {active.length >= 2 && <div class="cmp-verdict">
        <div class="cmp-verdict-head"><span class="eyebrow">{t(lang, 'compare.verdict')}</span><button type="button" class="btn btn-sm" onClick={copyShare} aria-live="polite">{copied ? t(lang, 'compare.copied') : t(lang, 'compare.copyLink')}</button></div>
        {mixedForms || mixedNamespaces ? <p class="muted cmp-verdict-mixed">{t(lang, 'compare.verdictMixed')}</p> : <ul class="cmp-verdict-list">{verdict.map((v) => <li key={v.label}><span>{v.label}</span><b>{v.value}</b></li>)}</ul>}
        <p class="cmp-verdict-note">{t(lang, 'compare.shareHint')}</p>
      </div>}
      {active.length >= 2 ? <div class="table-wrap cmp-wrap"><table class="cmp-table">
        <thead><tr>
          <th class="cmp-metric">{t(lang, 'agent.metric')}</th>
          {active.map((i) => <th key={i.slug} class="cmp-col"><a class="cmp-head" href={H(`/agent/${i.slug}/`)}><AgentIcon slug={i.slug} name={i.name} icon={i.icon} iconFallback={i.iconFallback} size={30} /><span><span class="name">{i.name}</span><span class="cmp-sub">{formLabel(lang, i.form)}</span></span></a></th>)}
        </tr></thead>
        <tbody>
          {visibleRows.map((row) => {
            const winners = row.kind === 'num' ? best(row) : new Set<string>();
            return <tr key={row.key}>
              <th class="cmp-metric" scope="row">{row.label}</th>
              {active.map((i) => {
                const win = winners.has(i.slug);
                if (row.kind === 'num') { const v = row.get(i); return <td key={i.slug} class={`cmp-cell num${win ? ' is-best' : ''}`}>{v == null ? '—' : row.fmt(v)}{win && <i class="cmp-dot" role="img" aria-label={lang === 'en' ? 'Best in row' : '本行最优'} />}</td>; }
                return <td key={i.slug} class="cmp-cell">{row.get(i)}</td>;
              })}
            </tr>;
          })}
        </tbody>
      </table></div> : (
        <div class="cmp-empty"><span class="eyebrow">Compare</span><h3 aria-level={2}>{t(lang, 'compare.emptyTitle')}</h3><p class="muted">{t(lang, 'compare.empty')}</p>
          <div class="row" style="justify-content:center;margin-top:12px"><button type="button" class="btn btn-sm" data-command-open>{t(lang, 'search.open')}</button><a class="btn btn-sm" href={H('/top/open/all/month/')}>{t(lang, 'nav.board')}</a></div>
        </div>
      )}
      <div class="cmp-next">
        <div class="cmp-next-head"><span class="eyebrow">{t(lang, 'compare.nextTitle')}</span><p class="muted">{t(lang, 'compare.nextBody')}</p></div>
        <div class="cmp-next-links"><a class="btn btn-sm" href={H(`/forms/${guideForm}/`)}>{t(lang, 'compare.nextGuide')}</a><a class="btn btn-sm" href={H('/top/open/all/month/')}>{t(lang, 'compare.nextBoard')}</a></div>
      </div>
      <p class="cmp-foot"><i class="cmp-dot" /> {t(lang, 'compare.bestNote')} <a href={H('/about/')}>{t(lang, 'rank.method')}</a>.</p>
    </div>
  );
}
