import { useRef, useState } from 'preact/hooks';
import type { Lang } from '../i18n/dict';
import { t } from '../i18n/dict';
import type { PodcastEpisode } from '../lib/media';
import { track } from '../lib/nav';
import './PodcastPlayer.css';

const minutes = (seconds: number, lang: Lang): string => {
  if (!seconds) return '';
  const value = Math.max(1, Math.round(seconds / 60));
  return lang === 'zh' ? `${value} 分钟` : `${value} min`;
};
interface Props {
  lang: Lang;
  showName: string;
  episodes: PodcastEpisode[];
}

const clock = (seconds: number): string => {
  if (!Number.isFinite(seconds) || seconds <= 0) return '0:00';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.floor(seconds % 60);
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
};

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

export default function PodcastPlayer({ lang, showName, episodes }: Props) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [active, setActive] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [error, setError] = useState(false);
  const played = useRef<Set<string>>(new Set());

  const toggle = (episode: PodcastEpisode) => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!played.current.has(episode.id)) {
      played.current.add(episode.id);
      track('play', { a: 'podcast' });
    }
    if (active === episode.id) {
      if (audio.paused) audio.play().catch(() => setError(true));
      else audio.pause();
      return;
    }
    setActive(episode.id);
    setTime(0);
    setDuration(episode.duration || 0);
    setError(false);
    audio.src = episode.audio;
    audio.load();
    audio.play().catch(() => setError(true));
  };

  const seek = (value: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(value)) return;
    audio.currentTime = value;
    setTime(value);
  };

  const activeEpisode = episodes.find((e) => e.id === active);

  return (
    <div class="ep-player">
      {/* biome-ignore lint/a11y/useMediaCaption: episode audio is third-party RSS and ships without a caption track */}
      <audio
        ref={audioRef}
        preload="none"
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => {
          setPlaying(false);
          setTime(0);
        }}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => {
          if (Number.isFinite(event.currentTarget.duration)) setDuration(event.currentTarget.duration);
        }}
        onError={() => {
          setError(true);
          setPlaying(false);
        }}
      />
      <ol class="ep-list">
        {episodes.map((episode, index) => {
          const isActive = active === episode.id;
          return (
            <li class={`ep-row${isActive ? ' is-active' : ''}`} key={episode.id}>
              <div class="ep-main">
                <span class="ep-index mono">{String(index + 1).padStart(2, '0')}</span>
                <button
                  type="button"
                  class={`ep-toggle${isActive && playing ? ' is-playing' : ''}`}
                  onClick={() => toggle(episode)}
                  aria-label={`${isActive && playing ? t(lang, 'podcast.pause') : t(lang, 'podcast.play')} — ${episode.title}`}
                >
                  {isActive && playing ? (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                      <rect x="2" y="1.5" width="3" height="9" rx="0.8" />
                      <rect x="7" y="1.5" width="3" height="9" rx="0.8" />
                    </svg>
                  ) : (
                    <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true">
                      <path d="M3 1.6a.8.8 0 0 1 1.2-.7l6 4.4a.9.9 0 0 1 0 1.4l-6 4.4A.8.8 0 0 1 3 10.4z" />
                    </svg>
                  )}
                </button>
                <div class="ep-copy">
                  <span class="ep-meta mono">
                    <time datetime={episode.date}>{mdDate(episode.date, lang)}</time>
                    {episode.duration > 0 && <span>· {minutes(episode.duration, lang)}</span>}
                  </span>
                  <span class="ep-title">{episode.title}</span>
                  {episode.summary && <span class="ep-summary">{episode.summary}</span>}
                </div>
                {episode.link && (
                  <a
                    class="ep-link mono"
                    href={episode.link}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${t(lang, 'podcast.showNotes')} — ${episode.title}`}
                  >
                    {t(lang, 'podcast.showNotes')} ↗
                  </a>
                )}
              </div>
              {isActive && (
                <div class="ep-bar">
                  <input
                    class="ep-range"
                    type="range"
                    min="0"
                    max={Math.max(duration, 1)}
                    step="1"
                    value={Math.min(time, Math.max(duration, 1))}
                    onInput={(event) => seek(Number(event.currentTarget.value))}
                    aria-label={t(lang, 'podcast.seek')}
                    aria-valuetext={`${clock(time)} / ${clock(duration)}`}
                  />
                  <span class="ep-time mono">
                    {clock(time)} / {clock(duration)}
                  </span>
                  <span class="ep-live mono" aria-hidden="true">
                    {playing ? '▶' : '❚❚'}
                  </span>
                </div>
              )}
              {isActive && error && (
                <p class="ep-error" role="status">
                  {t(lang, 'podcast.audioError')}
                </p>
              )}
            </li>
          );
        })}
      </ol>
      <p class="ep-hint mono">
        {t(lang, 'podcast.playerHint')}
        {activeEpisode ? ` · ${showName}` : ''}
      </p>
    </div>
  );
}
