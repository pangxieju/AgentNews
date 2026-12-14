import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const PODCAST_FILE = join(ROOT, 'data', 'media', 'podcasts.json');
const VIDEO_FILE = join(ROOT, 'data', 'media', 'videos.json');

export type PodcastEpisode = {
  id: string;
  title: string;
  date: string;
  summary: string;
  duration: number;
  audio: string;
  link: string;
};

export type PodcastShowFeed = {
  feed: string;
  updated: string;
  episodes: PodcastEpisode[];
};

export type PodcastMedia = {
  updated: string;
  shows: Record<string, PodcastShowFeed>;
};

export type VideoItem = {
  id: string;
  title: string;
  channel: string;
  channelSlug: string;
  date: string;
  summary: string;
  thumb: string;
  url: string;
};

export type VideoChannel = { slug: string; name: string; count: number };

export type VideoMedia = {
  updated: string;
  channels: VideoChannel[];
  items: VideoItem[];
};

const EMPTY_PODCASTS: PodcastMedia = { updated: '', shows: {} };
const EMPTY_VIDEOS: VideoMedia = { updated: '', channels: [], items: [] };

function readJson(file: string): unknown {
  try {
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

const isEpisode = (e: unknown): e is PodcastEpisode => {
  const v = e as PodcastEpisode;
  return (
    !!v &&
    typeof v.id === 'string' &&
    typeof v.title === 'string' &&
    typeof v.date === 'string' &&
    typeof v.audio === 'string' &&
    /^https:\/\//.test(v.audio)
  );
};

export function loadPodcastMedia(): PodcastMedia {
  const raw = readJson(PODCAST_FILE) as PodcastMedia | null;
  if (!raw || typeof raw !== 'object' || !raw.shows || typeof raw.shows !== 'object') {
    return EMPTY_PODCASTS;
  }
  const shows: Record<string, PodcastShowFeed> = {};
  for (const [slug, feed] of Object.entries(raw.shows)) {
    if (!feed || !Array.isArray(feed.episodes)) continue;
    shows[slug] = {
      feed: typeof feed.feed === 'string' ? feed.feed : '',
      updated: typeof feed.updated === 'string' ? feed.updated : '',
      episodes: feed.episodes.filter(isEpisode).slice(0, 12),
    };
  }
  return { updated: typeof raw.updated === 'string' ? raw.updated : '', shows };
}

const isVideo = (v: unknown): v is VideoItem => {
  const item = v as VideoItem;
  return (
    !!item &&
    /^[A-Za-z0-9_-]{8,20}$/.test(item.id ?? '') &&
    typeof item.title === 'string' &&
    typeof item.channel === 'string' &&
    typeof item.date === 'string' &&
    /^https:\/\//.test(item.thumb ?? '')
  );
};

export function loadVideoMedia(): VideoMedia {
  const raw = readJson(VIDEO_FILE) as VideoMedia | null;
  if (!raw || !Array.isArray(raw.items)) return EMPTY_VIDEOS;
  const items = raw.items.filter(isVideo);
  const channels = Array.isArray(raw.channels)
    ? raw.channels.filter((c): c is VideoChannel => !!c && typeof c.slug === 'string' && typeof c.name === 'string')
    : [];
  return {
    updated: typeof raw.updated === 'string' ? raw.updated : '',
    channels,
    items,
  };
}

export const podcastEpisodes = (media: PodcastMedia, slug: string): PodcastEpisode[] =>
  media.shows[slug]?.episodes ?? [];

export const podcastFeedUrl = (media: PodcastMedia, slug: string): string =>
  media.shows[slug]?.feed ?? '';

export const latestEpisodeDate = (episodes: PodcastEpisode[]): string => {
  let latest = '';
  for (const episode of episodes) if (episode.date > latest) latest = episode.date;
  return latest;
};

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
  return `${m}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
}

export function formatMinutes(seconds: number, lang: 'zh' | 'en'): string {
  if (!seconds) return '';
  const minutes = Math.max(1, Math.round(seconds / 60));
  return lang === 'zh' ? `${minutes} 分钟` : `${minutes} min`;
}
