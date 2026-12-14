export function visit(href: string): void {
  if (typeof document === 'undefined') return;
  const a = document.createElement('a');
  a.href = href;
  a.style.display = 'none';
  document.body.appendChild(a);
  try {
    a.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
  } finally {
    a.remove();
  }
}
type TrackFn = (event: string, extra?: Record<string, string>) => void;
export function track(event: string, extra?: Record<string, string>): void {
  if (typeof window === 'undefined') return;
  const fn = (window as Window & { anTrack?: TrackFn }).anTrack;
  if (fn) fn(event, extra);
}
