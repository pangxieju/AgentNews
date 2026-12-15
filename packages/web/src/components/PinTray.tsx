import { useEffect, useState } from 'preact/hooks';
import { type Lang, pathFor, t } from '../i18n/dict';
import { clearPins, PIN_EVENT, readPins, removePin } from '../lib/pins';
import { readSearchIndex, type SearchAgent } from '../lib/search-index';
import AgentIcon from './AgentIcon';

interface Props {
  lang: Lang;
}
export default function PinTray({ lang }: Props) {
  const [pins, setPins] = useState<string[]>([]);
  const [meta, setMeta] = useState<Record<string, SearchAgent>>({});
  useEffect(() => {
    setPins(readPins());
    const index = readSearchIndex();
    setMeta(Object.fromEntries(index.agents.map((a) => [a.s, a])));
    const onPins = (e: Event) => setPins((e as CustomEvent<string[]>).detail ?? readPins());
    window.addEventListener(PIN_EVENT, onPins);
    return () => window.removeEventListener(PIN_EVENT, onPins);
  }, []);
  if (pins.length === 0) return null;
  const items = pins.map((s) => {
    const a = meta[s];
    return {
      slug: s,
      name: a?.n ?? s,
      icon: a?.i ?? null,
      iconFallback: a?.if ?? null,
    };
  });
  const href =
    pathFor(lang, '/compare/') +
    `?${pins.map((s, i) => `${['a', 'b', 'c'][i]}=${s}`).join('&')}`;
  const afterRemoval = (next: string[]) => {
    requestAnimationFrame(() => {
      if (next.length > 0) {
        document.querySelector<HTMLElement>('.pin-tray .pin-x')?.focus();
        return;
      }
      document.getElementById('main')?.focus();
    });
  };
  return (
    <div class="pin-tray" role="region" aria-label={t(lang, 'tray.aria')}>
      <div class="pin-tray-inner">
        <span class="pin-tray-label">
          {t(lang, 'tray.label')} <b>{pins.length}</b>/3
        </span>
        <ul class="pin-tray-list">
          {items.map((i) => (
            <li key={i.slug}>
              <AgentIcon slug={i.slug} name={i.name} icon={i.icon} iconFallback={i.iconFallback} size={20} />
              <span class="pin-name">{i.name}</span>
              <button
                type="button"
                class="pin-x"
                aria-label={t(lang, 'tray.remove', { name: i.name })}
                onClick={() => {
                  const next = removePin(i.slug);
                  setPins(next);
                  afterRemoval(next);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
        <div class="pin-tray-actions">
          {pins.length >= 2 ? (
            <a class="btn btn-primary btn-sm" href={href}>{t(lang, 'tray.compare', { n: pins.length })}</a>
          ) : (
            <span class="pin-hint">{t(lang, 'tray.hint')}</span>
          )}
          <button
            type="button"
            class="pin-clear"
            onClick={() => {
              const next = clearPins();
              setPins(next);
              afterRemoval(next);
            }}
          >
            {t(lang, 'tray.clear')}
          </button>
        </div>
      </div>
    </div>
  );
}
