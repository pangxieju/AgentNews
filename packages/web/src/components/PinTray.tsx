import { useEffect, useState } from 'preact/hooks';
import { type Lang, pathFor, t } from '../i18n/dict';
import { clearPins, PIN_EVENT, readPins, removePin } from '../lib/pins';
import { loadSearchIndex, readSearchIndex, type SearchAgent } from '../lib/search-index';
import AgentIcon from './AgentIcon';
import { pinQuery } from './ui';

interface Props { lang: Lang }
export default function PinTray({ lang }: Props) {
  const [pins, setPins] = useState<string[]>([]);
  const [meta, setMeta] = useState<Record<string, SearchAgent>>({});
  useEffect(() => {
    const applyIndex = (index: { agents: SearchAgent[] }) => setMeta(Object.fromEntries(index.agents.map((a) => [a.s, a])));
    const initial = readPins();
    setPins(initial);
    const cached = readSearchIndex(lang);
    if (cached.agents.length) applyIndex(cached);
    else if (initial.length) void loadSearchIndex(lang).then(applyIndex);
    const onPins = (e: Event) => { const next = (e as CustomEvent<string[]>).detail ?? readPins(); setPins(next); if (next.length && !cached.agents.length) void loadSearchIndex(lang).then(applyIndex); };
    window.addEventListener(PIN_EVENT, onPins);
    return () => window.removeEventListener(PIN_EVENT, onPins);
  }, [lang]);
  if (pins.length === 0) return null;
  const items = pins.map((s) => ({ slug: s, name: meta[s]?.n ?? s, icon: meta[s]?.i ?? null, iconFallback: meta[s]?.if ?? null }));
  const href = `${pathFor(lang, '/compare/')}?${pinQuery(pins)}`;
  const drop = (fn: () => string[]) => { const next = fn(); setPins(next); requestAnimationFrame(() => { if (next.length > 0) document.querySelector<HTMLElement>('.pin-tray .pin-x')?.focus(); else document.getElementById('main')?.focus(); }); };
  return (
    <div class="pin-tray" role="region" aria-label={t(lang, 'tray.aria')}>
      <div class="pin-tray-inner">
        <span class="pin-tray-label">{t(lang, 'tray.label')} <b>{pins.length}</b>/3</span>
        <ul class="pin-tray-list">
          {items.map((i) => <li key={i.slug}><AgentIcon slug={i.slug} name={i.name} icon={i.icon} iconFallback={i.iconFallback} size={20} /><span class="pin-name">{i.name}</span><button type="button" class="pin-x" aria-label={t(lang, 'tray.remove', { name: i.name })} onClick={() => drop(() => removePin(i.slug))}>×</button></li>)}
        </ul>
        <div class="pin-tray-actions">
          {pins.length >= 2 ? <a class="btn btn-primary btn-sm" href={href}>{t(lang, 'tray.compare', { n: pins.length })}</a> : <span class="pin-hint">{t(lang, 'tray.hint')}</span>}
          <button type="button" class="pin-clear" onClick={() => drop(clearPins)}>{t(lang, 'tray.clear')}</button>
        </div>
      </div>
    </div>
  );
}
