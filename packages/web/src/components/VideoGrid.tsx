import { useEffect, useRef, useState } from 'preact/hooks';
import { type Lang, t } from '../i18n/dict';
import type { VideoChannel, VideoItem } from '../lib/media';
import { track } from '../lib/nav';
import './VideoGrid.css';

const MD_FMT: Record<Lang, Intl.DateTimeFormat> = {
  en: new Intl.DateTimeFormat('en-US', { month: '2-digit', day: '2-digit', timeZone: 'UTC' }),
  zh: new Intl.DateTimeFormat('zh-CN', { month: '2-digit', day: '2-digit', timeZone: 'UTC' }),
};
const mdDate = (iso: string, lang: Lang): string => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return iso;
  const parts = MD_FMT[lang].formatToParts(new Date(`${iso.slice(0, 10)}T00:00:00Z`));
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${pick('month')}-${pick('day')}`;
};

interface Props {
  lang: Lang;
  items: VideoItem[];
  channels: VideoChannel[];
}

export default function VideoGrid({ lang, items, channels }: Props) {
  const [filter, setFilter] = useState('all');
  const [active, setActive] = useState<string | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);
  const visible = filter === 'all' ? items : items.filter((item) => item.channelSlug === filter);
  const allLabel = lang === 'zh' ? '全部' : 'All';

  useEffect(() => {
    const channel = new URLSearchParams(window.location.search).get('channel');
    if (channel && channels.some((c) => c.slug === channel)) setFilter(channel);
  }, [channels]);

  useEffect(() => {
    if (active) frameRef.current?.focus();
  }, [active]);

  const choose = (slug: string) => {
    setFilter(slug);
    setActive(null);
    const url = new URL(window.location.href);
    if (slug === 'all') url.searchParams.delete('channel');
    else url.searchParams.set('channel', slug);
    window.history.replaceState(null, '', url);
  };

  return (
    <div class="vid-wrap">
      <div class="vid-filters" role="group" aria-label={t(lang, 'video.channelsLabel')}>
        <button
          type="button"
          class={`vid-chip${filter === 'all' ? ' is-on' : ''}`}
          aria-pressed={filter === 'all'}
          onClick={() => choose('all')}
        >
          {allLabel}
          <span>{items.length}</span>
        </button>
        {channels.map((channel) => (
          <button
            type="button"
            class={`vid-chip${filter === channel.slug ? ' is-on' : ''}`}
            aria-pressed={filter === channel.slug}
            onClick={() => choose(channel.slug)}
          >
            {channel.name}
            <span>{channel.count}</span>
          </button>
        ))}
      </div>
      {visible.length === 0 && <p class="vid-empty">{t(lang, 'video.empty')}</p>}
      <div class="vid-grid">
        {visible.map((item, index) => {
          const isActive = active === item.id;
          return (
            <article class={`vid-card${isActive ? ' is-active' : ''}`} key={item.id}>
              <div class="vid-frame">
                {isActive ? (
                  <iframe
                    ref={frameRef}
                    src={`https://www.youtube-nocookie.com/embed/${item.id}?autoplay=1&rel=0&modestbranding=1`}
                    title={item.title}
                    tabIndex={-1}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                    allowFullScreen
                    referrerPolicy="strict-origin-when-cross-origin"
                  />
                ) : (
                  <button
                    type="button"
                    class="vid-thumb"
                    onClick={() => {
                      track('play', { a: `video:${item.channelSlug}` });
                      setActive(item.id);
                    }}
                    aria-label={`${t(lang, 'video.play')} — ${item.title}`}
                  >
                    <img
                      src={item.thumb}
                      alt=""
                      loading={index < 3 ? 'eager' : 'lazy'}
                      fetchpriority={index === 0 ? 'high' : undefined}
                      width="480"
                      height="360"
                    />
                    <span class="vid-play" aria-hidden="true">
                      <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
                        <title>{t(lang, 'video.play')}</title>
                        <path d="M4 2.3a1 1 0 0 1 1.5-.9l8 5.7a1 1 0 0 1 0 1.8l-8 5.7A1 1 0 0 1 4 13.7z" />
                      </svg>
                    </span>
                  </button>
                )}
              </div>
              <div class="vid-body">
                <div class="vid-meta mono">
                  <span class="vid-source">{item.channel}</span>
                  <time datetime={item.date}>{mdDate(item.date, lang)}</time>
                </div>
                <h3 class="vid-title">{item.title}</h3>
                {item.summary && <p class="vid-summary">{item.summary}</p>}
                {isActive && (
                  <a
                    class="vid-ext mono"
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {t(lang, 'video.openYouTube')} ↗
                  </a>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
