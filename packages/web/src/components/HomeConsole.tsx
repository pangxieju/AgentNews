import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { formLabel, type Lang, pathFor, t } from '../i18n/dict';
import { track, visit } from '../lib/nav';
import { togglePin } from '../lib/pins';
import { fmt, fmtPct } from '../lib/shared';
import AgentIcon from './AgentIcon';
import { pinQuery, SearchSvg, toast, usePins } from './ui';
export type ConsoleItem = { slug: string; name: string; vendor: string | null; form: string; bucket: string; score: number | null; growth: number | null; installs: number | null; icon: string | null; iconFallback: string | null };
export type ConsoleJob = { id: string; label: string; forms: string[]; ranked: number };
interface Props { items: ConsoleItem[]; jobs: ConsoleJob[]; lang: Lang }
export default function HomeConsole({ items, jobs, lang }: Props) {
  const [job, setJob] = useState(jobs[0]?.id ?? 'coding');
  const [q, setQ] = useState('');
  const [active, setActive] = useState(0);
  const [pins, setPins] = usePins();
  const [focusIdx, setFocusIdx] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const H = (p: string) => pathFor(lang, p);
  const jobDef = jobs.find((j) => j.id === job) ?? jobs[0];
  const needle = q.trim().toLowerCase();
  const searching = needle.length > 0;
  const results = useMemo(() => {
    const base = searching ? items.filter((i) => `${i.name} ${i.slug} ${i.vendor ?? ''} ${formLabel(lang, i.form)}`.toLowerCase().includes(needle)) : items.filter((i) => jobDef?.forms.includes(i.form));
    return base.slice().sort((a, b) => (b.score ?? -1) - (a.score ?? -1)).slice(0, searching ? 12 : 8);
  }, [items, jobDef, searching, needle, lang]);
  const verdict = useMemo(() => { const forms = new Set(jobDef?.forms ?? []); return items.filter((i) => forms.has(i.form) && i.score != null).slice().sort((a, b) => (b.score ?? 0) - (a.score ?? 0)).slice(0, 3); }, [items, jobDef]);
  useEffect(() => setActive(0), [needle, job]);
  const go = (slug: string) => { track(searching ? 'search' : 'pick', { a: slug }); visit(H(`/agent/${slug}/`)); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => Math.min(i + 1, results.length - 1)); return; }
    if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => Math.max(i - 1, 0)); return; }
    if (e.key === 'Enter') { const hit = results[active]; if (hit) { e.preventDefault(); go(hit.slug); } return; }
    if (e.key === 'Escape') { if (q) { e.preventDefault(); setQ(''); } else inputRef.current?.blur(); }
  };
  const onTabKeyDown = (e: KeyboardEvent) => {
    if (!jobs.length) return;
    const idx = jobs.findIndex((j) => j.id === job);
    if (idx < 0) return;
    let next = idx;
    if (e.key === 'ArrowRight') next = (idx + 1) % jobs.length;
    else if (e.key === 'ArrowLeft') next = (idx - 1 + jobs.length) % jobs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = jobs.length - 1;
    else return;
    e.preventDefault();
    const target = jobs[next];
    if (!target) return;
    setJob(target.id);
    document.getElementById(`console-tab-${target.id}`)?.focus();
  };
  const addCompare = (e: Event, item: ConsoleItem) => {
    e.preventDefault(); e.stopPropagation();
    const next = togglePin(item.slug);
    setPins(next);
    toast(next.includes(item.slug) ? t(lang, 'rank.pinned', { name: item.name, n: next.length }) : t(lang, 'rank.unpinned', { name: item.name }), next.length >= 2 ? { label: t(lang, 'rank.pinnedCta'), href: `${H('/compare/')}?${pinQuery(next)}` } : undefined);
  };
  const compareTop = pinQuery(verdict.map((r) => r.slug));
  const hint = searching ? (lang === 'en' ? `Searching all forms · ${results.length} ${results.length === 1 ? 'match' : 'matches'}` : `全站搜索 · ${results.length} 个结果`) : (lang === 'en' ? `Top ${results.length} in ${jobDef?.label ?? ''} · ↑↓ to move · ↵ to open` : `${jobDef?.label ?? ''}前 ${results.length} 名 · ↑↓ 选择 · ↵ 打开`);
  return (
    <section class="console" aria-label={lang === 'en' ? 'Find an agent' : '查找 agent'}>
      <style>{'#console-input::-webkit-search-cancel-button { display: none; }'}</style>
      <div class="console-top">
        <div class="console-tabs" role="tablist" aria-label={t(lang, 'home.jobs')} onKeyDown={(e) => onTabKeyDown(e as unknown as KeyboardEvent)}>
          {jobs.map((j) => <button key={j.id} id={`console-tab-${j.id}`} type="button" role="tab" class="console-tab" aria-selected={job === j.id} aria-controls="console-panel" tabIndex={job === j.id ? 0 : -1} onClick={() => setJob(j.id)}>{j.label}</button>)}
        </div>
        <span class="console-hint" aria-live="polite">{hint}</span>
      </div>
      <div class="console-main" id="console-panel" role="tabpanel" aria-labelledby={jobDef ? `console-tab-${jobDef.id}` : undefined}>
        <div class="console-search">
          <SearchSvg size={17} />
          <input ref={inputRef} id="console-input" type="search" value={q} placeholder={t(lang, 'home.consolePlaceholder')} aria-label={t(lang, 'home.consolePlaceholder')} autocomplete="off" onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)} onKeyDown={(e) => onKeyDown(e as unknown as KeyboardEvent)} />
          {q && <button type="button" class="console-clear" aria-label={t(lang, 'rank.clearSearch')} onClick={() => setQ('')}>×</button>}
          <span aria-hidden="true"><kbd>↵</kbd></span>
        </div>
        <div class="console-list" role="list" aria-label={searching ? t(lang, 'home.results') : jobDef?.label}>
          {results.map((r, i) => {
            const on = pins.includes(r.slug);
            return (
              <div key={r.slug} role="listitem" aria-current={i === active ? 'true' : undefined} class={`console-row${i === active ? ' is-active' : ''}`} style={focusIdx === i ? 'outline:2px solid var(--accent);outline-offset:-2px' : undefined} onMouseEnter={() => setActive(i)}>
                <a class="cr-link" href={H(`/agent/${r.slug}/`)} style="display:contents" onFocus={() => setFocusIdx(i)} onBlur={() => setFocusIdx(null)}>
                  <AgentIcon slug={r.slug} name={r.name} icon={r.icon} iconFallback={r.iconFallback} size={24} />
                  <span class="cr-main"><span class="cr-name">{r.name}</span><span class="cr-meta">{formLabel(lang, r.form)}{r.vendor ? ` · ${r.vendor}` : ''}</span></span>
                  <span class="cr-score">{r.score ?? '—'}</span>
                  <span class="cr-growth">{r.growth != null ? fmtPct(r.growth) : '—'}</span>
                </a>
                <button type="button" class={`cr-add${on ? ' is-on' : ''}`} aria-pressed={on} aria-label={on ? t(lang, 'rank.unpin', { name: r.name }) : t(lang, 'rank.pin', { name: r.name })} title={t(lang, 'rank.pinTitle')} onClick={(e) => addCompare(e as unknown as Event, r)}>{on ? '✓' : '+'}</button>
              </div>
            );
          })}
          {results.length === 0 && <p class="console-empty" role="listitem">{t(lang, 'home.noResults')} <a href={H('/top/open/all/month/')}>{t(lang, 'home.searchBoard')}</a></p>}
        </div>
        <aside class="console-side">
          <div class="console-side-head"><span class="eyebrow">{t(lang, 'home.topPick')} · {jobDef?.label}</span><span class="muted mono">{verdict.length}</span></div>
          {verdict.map((r, i) => (
            <a key={r.slug} class="verdict-row" href={H(`/agent/${r.slug}/`)}>
              <span class="verdict-rank">{i + 1}</span>
              <AgentIcon slug={r.slug} name={r.name} icon={r.icon} iconFallback={r.iconFallback} size={24} />
              <span class="verdict-name">{r.name}<em>{formLabel(lang, r.form)}{r.installs != null ? ` · ${fmt(r.installs)} ${lang === 'en' ? 'installs' : '安装'}` : ''}</em></span>
              <b>{r.score}</b>
            </a>
          ))}
          <div class="verdict-actions">
            <a class="btn btn-primary btn-sm" href={H(`/best/${job}/`)}>{t(lang, 'home.seeAnswer')}</a>
            {verdict.length >= 2 && <a class="btn btn-sm" href={`${H('/compare/')}?${compareTop}`}>{t(lang, 'home.compareTop3')}</a>}
          </div>
        </aside>
      </div>
    </section>
  );
}
