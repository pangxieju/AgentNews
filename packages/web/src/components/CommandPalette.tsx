import type { ComponentChildren } from 'preact';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { bucketText, formLabel, type Lang, pathFor, t } from '../i18n/dict';
import { track, visit } from '../lib/nav';
import { loadSearchIndex, preloadSearchIndex, readRecent, readSearchIndex, rememberVisit, type SearchAgent, type SearchIndex, type SearchPage } from '../lib/search-index';
import AgentIcon from './AgentIcon';
import { badgeClass, highlight, isTypingTarget, SearchSvg, tokensOf } from './ui';

interface Props { lang: Lang }
type Result = { kind: 'agent'; agent: SearchAgent } | { kind: 'page'; page: SearchPage };
const EMPTY: SearchIndex = { agents: [], pages: [] };
export default function CommandPalette({ lang }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [index, setIndex] = useState<SearchIndex>(EMPTY);
  const [recent, setRecent] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const prevFocus = useRef<HTMLElement | null>(null);
  const hrefOf = (a: SearchAgent) => pathFor(lang, `/agent/${a.s}/`);
  const tokens = useMemo(() => tokensOf(query), [query]);
  useEffect(() => {
    // 首屏后空闲预取索引，打开面板时无需等待；不阻塞 LCP
    const timer = setTimeout(() => preloadSearchIndex(lang), 1200);
    return () => clearTimeout(timer);
  }, [lang]);
  useEffect(() => {
    if (!open) return;
    let alive = true;
    const cached = readSearchIndex(lang);
    if (cached.agents.length || cached.pages.length) setIndex(cached);
    loadSearchIndex(lang).then((idx) => { if (alive) setIndex(idx); });
    return () => { alive = false; };
  }, [open, lang]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); setOpen((o) => !o); }
      else if (e.key === '/' && !open && !isTypingTarget(e.target)) { e.preventDefault(); setOpen(true); }
    };
    const onClick = (e: MouseEvent) => { const trigger = (e.target as Element | null)?.closest?.('[data-command-open]'); if (!trigger) return; e.preventDefault(); setOpen(true); };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => { document.removeEventListener('keydown', onKey); document.removeEventListener('click', onClick); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    prevFocus.current = document.activeElement as HTMLElement | null;
    setQuery(''); setActive(0); setRecent(readRecent());
    document.body.classList.add('an-modal-open');
    inputRef.current?.focus();
    return () => { document.body.classList.remove('an-modal-open'); prevFocus.current?.focus?.(); };
  }, [open]);
  const agentResults = useMemo(() => {
    if (!tokens.length) {
      if (recent.length) {
        const byHref = new Map(index.agents.map((a) => [hrefOf(a), a] as const));
        const hits = recent.map((h) => byHref.get(h)).filter((a): a is SearchAgent => !!a);
        if (hits.length) return hits.slice(0, 6);
      }
      return [...index.agents].sort((a, b) => (b.sc ?? -1) - (a.sc ?? -1)).slice(0, 6);
    }
    const needle = query.trim().toLowerCase();
    const rank = (a: SearchAgent) => {
      const name = a.n.toLowerCase();
      let r = 0;
      if (name === needle) r += 1000; else if (name.startsWith(needle)) r += 400; else if (name.includes(needle)) r += 200;
      if (a.s.toLowerCase().includes(needle)) r += 100;
      if ((a.v ?? '').toLowerCase().includes(needle)) r += 60;
      return r + (a.sc ?? -1);
    };
    return index.agents
      .filter((a) => { const form = `${formLabel('zh', a.f)} ${formLabel('en', a.f)}`; return tokens.every((tok) => `${a.n} ${a.s} ${a.v ?? ''} ${form}`.toLowerCase().includes(tok)); })
      .sort((a, b) => rank(b) - rank(a))
      .slice(0, 8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index.agents, tokens, query, recent, lang]);
  const pageResults = useMemo(() => (!tokens.length ? index.pages.slice(0, 5) : index.pages.filter((p) => tokens.every((tok) => `${p.l} ${p.k} ${p.a ?? ''}`.toLowerCase().includes(tok))).slice(0, 5)), [index.pages, tokens]);
  const flat = useMemo<Result[]>(() => [...agentResults.map((agent) => ({ kind: 'agent' as const, agent })), ...pageResults.map((page) => ({ kind: 'page' as const, page }))], [agentResults, pageResults]);
  useEffect(() => { setActive((i) => Math.max(0, Math.min(i, flat.length - 1))); }, [flat.length]);
  useEffect(() => { if (open) document.getElementById(`pal-opt-${active}`)?.scrollIntoView({ block: 'nearest' }); }, [active, open]);
  const close = () => setOpen(false);
  const choose = (result: Result | undefined) => {
    if (!result) return;
    const href = result.kind === 'agent' ? hrefOf(result.agent) : result.page.h;
    track('search', { a: result.kind === 'agent' ? result.agent.s : '', q: query.trim().slice(0, 80) });
    rememberVisit(href); setOpen(false); visit(href);
  };
  const onInputKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); return; }
    if (!flat.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); setActive((i) => (i + 1) % flat.length); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((i) => (i - 1 + flat.length) % flat.length); }
    else if (e.key === 'Home') { e.preventDefault(); setActive(0); }
    else if (e.key === 'End') { e.preventDefault(); setActive(flat.length - 1); }
    else if (e.key === 'Enter') { e.preventDefault(); choose(flat[active]); }
  };
  if (!open) return null;
  const agentHeading = tokens.length ? t(lang, 'search.agents') : recent.length && agentResults.length ? t(lang, 'search.recent') : t(lang, 'search.top');
  const pagesLabel = t(lang, 'search.pages');
  const openAria = t(lang, 'search.open');
  let optionIndex = -1;
  const option = (key: string, cls: string, onClick: () => void, children: ComponentChildren) => {
    optionIndex += 1;
    const i = optionIndex;
    return (
      // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard handled by the combobox input
      // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the combobox input (aria-activedescendant)
      <div key={key} id={`pal-opt-${i}`} role="option" aria-selected={active === i} class={`pal-item${cls}${active === i ? ' is-active' : ''}`} onMouseMove={() => setActive(i)} onClick={onClick}>{children}</div>
    );
  };
  const section = (label: string, count: number, body: ComponentChildren) => (
    <div class="pal-section" role="group" aria-label={label}><div class="pal-section-head"><span>{label}</span><span class="pal-section-count">{count}</span></div>{body}</div>
  );
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: overlay handles click-outside and Escape
    <div class="pal-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} onKeyDown={(e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(); return; }
      if (e.key === 'Tab') { e.preventDefault(); if (document.activeElement === inputRef.current) closeBtnRef.current?.focus(); else inputRef.current?.focus(); }
    }}>
      <div class="pal-dialog" role="dialog" aria-modal="true" aria-label={openAria}>
        <div class="pal-input-row">
          <SearchSvg size={17} />
          <input ref={inputRef} class="pal-input" type="text" value={query} placeholder={t(lang, 'search.placeholder')} aria-label={t(lang, 'search.placeholder')} role="combobox" aria-expanded="true" aria-controls="pal-list" aria-autocomplete="list" aria-activedescendant={flat.length ? `pal-opt-${active}` : undefined} autocomplete="off" spellcheck={false} onInput={(e) => { setQuery((e.currentTarget as HTMLInputElement).value); setActive(0); }} onKeyDown={onInputKeyDown} />
          <button ref={closeBtnRef} class="pal-close" type="button" aria-label={t(lang, 'search.close')} onClick={close}>Esc</button>
        </div>
        <div class="pal-body" ref={listRef} id="pal-list" role="listbox" aria-label={openAria}>
          {flat.length === 0 && <div class="pal-empty"><span class="eyebrow">∅</span><p>{t(lang, 'search.empty')}</p></div>}
          {agentResults.length > 0 && section(agentHeading, agentResults.length, agentResults.map((a) => option(`agent-${a.s}`, '', () => choose({ kind: 'agent', agent: a }), (
            <><AgentIcon slug={a.s} name={a.n} icon={a.i} iconFallback={a.if} size={26} /><span class="pal-main"><span class="pal-name">{highlight(a.n, tokens, 'pal-mark')}</span><span class="pal-meta">{formLabel(lang, a.f)}{a.v ? <span> · {highlight(a.v, tokens, 'pal-mark')}</span> : null}{a.sc != null ? ` · ${a.sc}` : ''}</span></span><span class="pal-side"><span class={`badge ${badgeClass(a.b)}`}>{bucketText(lang, a.b)}</span></span></>
          ))))}
          {pageResults.length > 0 && section(pagesLabel, pageResults.length, pageResults.map((p) => option(`page-${p.h}`, ' pal-item-page', () => choose({ kind: 'page', page: p }), (
            <><span class="pal-page-mark" aria-hidden="true">↗</span><span class="pal-main"><span class="pal-name">{highlight(p.l, tokens, 'pal-mark')}</span><span class="pal-meta">{highlight(p.k, tokens, 'pal-mark')}</span></span></>
          ))))}
        </div>
        <div class="pal-foot"><span>{t(lang, 'search.hint')}</span><span class="pal-foot-count" role="status">{t(lang, 'search.results', { n: flat.length })}</span></div>
      </div>
    </div>
  );
}
