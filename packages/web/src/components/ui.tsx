import { useEffect, useState } from 'preact/hooks';
import type { Lang } from '../i18n/dict';
import { PIN_EVENT, readPins } from '../lib/pins';
export type ToastAction = { label: string; href: string };
export const toast = (message: string, action?: ToastAction): void => { (window as unknown as { anToast?: (m: string, a?: ToastAction) => void }).anToast?.(message, action); };
type TrackFn = (e: string, extra?: Record<string, string>) => void;
export const anTrack = (): TrackFn | undefined => (window as unknown as { anTrack?: TrackFn }).anTrack;
export const usePins = () => {
  const [pins, setPins] = useState<string[]>([]);
  useEffect(() => { setPins(readPins()); const onPins = (e: Event) => setPins((e as CustomEvent<string[]>).detail ?? readPins()); window.addEventListener(PIN_EVENT, onPins); return () => window.removeEventListener(PIN_EVENT, onPins); }, []);
  return [pins, setPins] as const;
};
export const SearchSvg = ({ size }: { size: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M10.68 11.74a6 6 0 0 1-7.922-8.982 6 6 0 0 1 8.982 7.922l3.04 3.04a.749.749 0 0 1-.326 1.275.749.749 0 0 1-.734-.215ZM11.5 7a4.499 4.499 0 1 0-8.997 0A4.499 4.499 0 0 0 11.5 7Z" /></svg>
);
export const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const tokensOf = (q: string): string[] => q.trim().toLowerCase().split(/\s+/).filter(Boolean);
export function highlight(text: string, tokens: string[], cls: string) {
  if (!tokens.length) return text;
  const re = new RegExp(`(${tokens.map(escapeRe).join('|')})`, 'ig');
  return text.split(re).map((part, i) => (tokens.includes(part.toLowerCase()) ? <mark key={i} class={cls}>{part}</mark> : part));
}
export const isTypingTarget = (target: EventTarget | null): boolean => { const el = target as HTMLElement | null; if (!el) return false; const tag = el.tagName; return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable; };
const MD_FMT: Record<Lang, Intl.DateTimeFormat> = { en: new Intl.DateTimeFormat('en-US', { month: '2-digit', day: '2-digit', timeZone: 'UTC' }), zh: new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', timeZone: 'UTC' }) };
export const mdDate = (iso: string, lang: Lang): string => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso;
  const parts = MD_FMT[lang].formatToParts(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${pick('month')}-${pick('day')}`;
};
export const SLOT_KEYS = ['a', 'b', 'c'] as const;
export const pinQuery = (slugs: string[]): string => slugs.map((s, i) => `${SLOT_KEYS[i]}=${s}`).join('&');
export const badgeClass = (b: string): string => (b === 'open' ? 'b-open' : b === 'semi' ? 'b-semi' : 'b-closed');
