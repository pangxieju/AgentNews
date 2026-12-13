import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { bucketText, formLabel, type Lang, pathFor, t } from '../i18n/dict';
import { track, visit } from '../lib/nav';
import {
  readRecent,
  readSearchIndex,
  rememberVisit,
  type SearchAgent,
  type SearchIndex,
  type SearchPage,
} from '../lib/search-index';
import AgentIcon from './AgentIcon';

interface Props {
  lang: Lang;
}

type Result =
  | { kind: 'agent'; agent: SearchAgent }
  | { kind: 'page'; page: SearchPage };

const EMPTY: SearchIndex = { agents: [], pages: [] };

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function tokensOf(q: string): string[] {
  return q.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

/** 高亮所有命中 token（大小写不敏感），没有 token 时原样返回 */
function highlight(text: string, tokens: string[]) {
  if (!tokens.length) return text;
  const re = new RegExp(`(${tokens.map(escapeRe).join('|')})`, 'ig');
  return text
    .split(re)
    .map((part, i) =>
      tokens.includes(part.toLowerCase()) ? (
        <mark key={i} class="pal-mark">
          {part}
        </mark>
      ) : (
        part
      ),
    );
}

function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * 全站命令面板：⌘K / Ctrl K / 「/」打开。
 * 数据来自构建期内联的 #an-index，不走网络请求。
 */
export default function CommandPalette({ lang }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [index, setIndex] = useState<SearchIndex>(EMPTY);
  const [recent, setRecent] = useState<string[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const prevFocus = useRef<HTMLElement | null>(null);

  const hrefOf = (a: SearchAgent) => pathFor(lang, `/agent/${a.s}/`);
  const tokens = useMemo(() => tokensOf(query), [query]);

  useEffect(() => {
    setIndex(readSearchIndex());
  }, []);

  /* ── 全局快捷键：⌘K / Ctrl K，以及不在输入框时的「/」 ── */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (e.key === '/' && !open && !isTypingTarget(e.target)) {
        e.preventDefault();
        setOpen(true);
      }
    };
    const onClick = (e: MouseEvent) => {
      const trigger = (e.target as Element | null)?.closest?.('[data-command-open]');
      if (!trigger) return;
      e.preventDefault();
      setOpen(true);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('click', onClick);
    };
  }, [open]);

  /* ── 打开时：锁滚动、聚焦、记录最近访问 ── */
  useEffect(() => {
    if (!open) return;
    prevFocus.current = document.activeElement as HTMLElement | null;
    setQuery('');
    setActive(0);
    setRecent(readRecent());
    document.body.classList.add('an-modal-open');
    inputRef.current?.focus();
    return () => {
      document.body.classList.remove('an-modal-open');
      prevFocus.current?.focus?.();
    };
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
      if (name === needle) r += 1000;
      else if (name.startsWith(needle)) r += 400;
      else if (name.includes(needle)) r += 200;
      if (a.s.toLowerCase().includes(needle)) r += 100;
      if ((a.v ?? '').toLowerCase().includes(needle)) r += 60;
      return r + (a.sc ?? -1);
    };
    return index.agents
      .filter((a) => {
        const form = `${formLabel('zh', a.f)} ${formLabel('en', a.f)}`;
        const hay = `${a.n} ${a.s} ${a.v ?? ''} ${form}`.toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      })
      .sort((a, b) => rank(b) - rank(a))
      .slice(0, 8);
    // hrefOf/lang 随 lang 变化；索引与查询是主要依赖
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index.agents, tokens, query, recent, lang]);

  const pageResults = useMemo(() => {
    if (!tokens.length) return index.pages.slice(0, 5);
    return index.pages
      .filter((p) => {
        const hay = `${p.l} ${p.k} ${p.a ?? ''}`.toLowerCase();
        return tokens.every((tok) => hay.includes(tok));
      })
      .slice(0, 5);
  }, [index.pages, tokens]);

  const flat = useMemo<Result[]>(
    () => [
      ...agentResults.map((agent) => ({ kind: 'agent' as const, agent })),
      ...pageResults.map((page) => ({ kind: 'page' as const, page })),
    ],
    [agentResults, pageResults],
  );

  useEffect(() => {
    setActive((i) => Math.max(0, Math.min(i, flat.length - 1)));
  }, [flat.length]);

  /* 选中项始终保持在可视区域内 */
  useEffect(() => {
    if (!open) return;
    document.getElementById(`pal-opt-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const close = () => setOpen(false);

  const choose = (result: Result | undefined) => {
    if (!result) return;
    const href = result.kind === 'agent' ? hrefOf(result.agent) : result.page.h;
    track('search', { a: result.kind === 'agent' ? result.agent.s : '' });
    rememberVisit(href);
    setOpen(false);
    visit(href);
  };

  const onInputKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
      return;
    }
    if (!flat.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1) % flat.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i - 1 + flat.length) % flat.length);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(flat.length - 1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(flat[active]);
    }
  };

  if (!open) return null;

  const agentHeading = tokens.length
    ? t(lang, 'search.agents')
    : recent.length && agentResults.length
      ? t(lang, 'search.recent')
      : t(lang, 'search.top');

  let optionIndex = -1;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: overlay handles click-outside and Escape
    <div
      class="pal-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          close();
          return;
        }
        // 焦点留在面板内（aria-modal）；结果导航使用 ↑↓ + Enter
        if (e.key === 'Tab') {
          e.preventDefault();
          inputRef.current?.focus();
        }
      }}
    >
      <div class="pal-dialog" role="dialog" aria-modal="true" aria-label={t(lang, 'search.open')}>
        <div class="pal-input-row">
          <svg width="17" height="17" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
            <path d="M10.68 11.74a6 6 0 0 1-7.922-8.982 6 6 0 0 1 8.982 7.922l3.04 3.04a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215ZM11.5 7a4.499 4.499 0 1 0-8.997 0A4.499 4.499 0 0 0 11.5 7Z" />
          </svg>
          <input
            ref={inputRef}
            class="pal-input"
            type="text"
            value={query}
            placeholder={t(lang, 'search.placeholder')}
            aria-label={t(lang, 'search.placeholder')}
            role="combobox"
            aria-expanded="true"
            aria-controls="pal-list"
            aria-autocomplete="list"
            aria-activedescendant={flat.length ? `pal-opt-${active}` : undefined}
            autocomplete="off"
            spellcheck={false}
            onInput={(e) => {
              setQuery((e.currentTarget as HTMLInputElement).value);
              setActive(0);
            }}
            onKeyDown={onInputKeyDown}
          />
          <button class="pal-close" type="button" aria-label={t(lang, 'search.close')} onClick={close}>
            Esc
          </button>
        </div>

        <div class="pal-body" ref={listRef} id="pal-list" role="listbox" aria-label={t(lang, 'search.open')}>
          {flat.length === 0 && (
            <div class="pal-empty">
              <span class="eyebrow">∅</span>
              <p>{t(lang, 'search.empty')}</p>
            </div>
          )}

          {agentResults.length > 0 && (
            <div class="pal-section" role="group" aria-label={agentHeading}>
              <div class="pal-section-head">
                <span>{agentHeading}</span>
                <span class="pal-section-count">{agentResults.length}</span>
              </div>
              {agentResults.map((a) => {
                optionIndex += 1;
                const i = optionIndex;
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard handled by the combobox input
                  // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the combobox input (aria-activedescendant)
                  <div
                    key={`agent-${a.s}`}
                    id={`pal-opt-${i}`}
                    role="option"
                    aria-selected={active === i}
                    class={`pal-item${active === i ? ' is-active' : ''}`}
                    onMouseMove={() => setActive(i)}
                    onClick={() => choose({ kind: 'agent', agent: a })}
                  >
                    <AgentIcon slug={a.s} name={a.n} icon={a.i} iconFallback={a.if} size={26} />
                    <span class="pal-main">
                      <span class="pal-name">{highlight(a.n, tokens)}</span>
                      <span class="pal-meta">
                        {formLabel(lang, a.f)}
                        {a.v ? <span> · {highlight(a.v, tokens)}</span> : null}
                        {a.sc != null ? ` · ${a.sc}` : ''}
                      </span>
                    </span>
                    <span class="pal-side">
                      <span class={`badge ${a.b === 'open' ? 'b-open' : a.b === 'semi' ? 'b-semi' : 'b-closed'}`}>
                        {bucketText(lang, a.b)}
                      </span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}

          {pageResults.length > 0 && (
            <div class="pal-section" role="group" aria-label={t(lang, 'search.pages')}>
              <div class="pal-section-head">
                <span>{t(lang, 'search.pages')}</span>
                <span class="pal-section-count">{pageResults.length}</span>
              </div>
              {pageResults.map((p) => {
                optionIndex += 1;
                const i = optionIndex;
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents: keyboard handled by the combobox input
                  // biome-ignore lint/a11y/useFocusableInteractive: focus stays on the combobox input (aria-activedescendant)
                  <div
                    key={`page-${p.h}`}
                    id={`pal-opt-${i}`}
                    role="option"
                    aria-selected={active === i}
                    class={`pal-item pal-item-page${active === i ? ' is-active' : ''}`}
                    onMouseMove={() => setActive(i)}
                    onClick={() => choose({ kind: 'page', page: p })}
                  >
                    <span class="pal-page-mark" aria-hidden="true">
                      ↗
                    </span>
                    <span class="pal-main">
                      <span class="pal-name">{highlight(p.l, tokens)}</span>
                      <span class="pal-meta">{highlight(p.k, tokens)}</span>
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div class="pal-foot">
          <span>{t(lang, 'search.hint')}</span>
          <span class="pal-foot-count" role="status">{t(lang, 'search.results', { n: flat.length })}</span>
        </div>
      </div>
    </div>
  );
}
