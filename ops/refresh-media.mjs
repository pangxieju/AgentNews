#!/usr/bin/env node
/**
 * 每日刷新播客与视频数据。
 *
 * - 播客：读取各节目官方 RSS，取最近 12 集（标题 / 日期 / 时长 / 音频地址）。
 * - 视频：读取 YouTube 频道 RSS，取最近更新，合并成站点视频流。
 *
 * 单一来源失败时保留上一次数据；全部失败时不覆盖文件。
 * 输出：data/media/podcasts.json、data/media/videos.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = join(ROOT, 'data', 'media');
const PODCAST_FILE = join(OUT_DIR, 'podcasts.json');
const VIDEO_FILE = join(OUT_DIR, 'videos.json');

const PODCAST_FEEDS = {
  'latent-space': 'https://podcast.latent.space/feed.xml',
  'practical-ai': 'https://feeds.transistor.fm/practical-ai-machine-learning-data-science-llm',
  twiml: 'https://feeds.megaphone.fm/MLN2155636147',
  mlst: 'https://anchor.fm/s/1e4a0eac/podcast/rss',
  'msr-podcast': 'https://feeds.blubrry.com/feeds/microsoftresearch.xml',
  'nvidia-ai-podcast': 'https://feeds.megaphone.fm/nvidiaaipodcast',
  'cognitive-revolution': 'https://feeds.megaphone.fm/RINTP3108857801',
  'eye-on-ai': 'https://rss.libsyn.com/shows/123267/destinations/727317.xml',
};

const CHANNELS = [
  { slug: 'anthropic', name: 'Anthropic', id: 'UCrDwWp7EBBv4NwvScIpBDOA' },
  { slug: 'openai', name: 'OpenAI', id: 'UCXZCJLdBC09xxGZ6gcdrc6A' },
  { slug: 'deepmind', name: 'Google DeepMind', id: 'UCP7jMXSY2xbc3KCAE0MHQ-A' },
  { slug: 'nvidia', name: 'NVIDIA', id: 'UCpmsQ0J0JzKwRZ9xA4tNnnA' },
  { slug: 'latent-space', name: 'Latent Space', id: 'UCvi5jNRoRVm436TVAXet1kQ' },
  { slug: 'ai-engineer', name: 'AI Engineer', id: 'UCLKPca3kwwd-B59HNr-_lvA' },
  { slug: 'msr', name: 'Microsoft Research', id: 'UCCb9_Kn8F_Opb3UCGm-lILQ' },
];

const EPISODES_PER_SHOW = 12;
const VIDEOS_TOTAL = 30;
const TIMEOUT_MS = 25_000;

function decodeEntities(input) {
  let s = String(input ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      try {
        return String.fromCodePoint(Number.parseInt(hex, 16));
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_, dec) => {
      try {
        return String.fromCodePoint(Number(dec));
      } catch {
        return '';
      }
    });
  const named = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
    mdash: '—',
    ndash: '–',
    hellip: '…',
    rsquo: '’',
    lsquo: '‘',
    ldquo: '“',
    rdquo: '”',
  };
  s = s.replace(/&([a-z]+);/gi, (m, name) => named[name.toLowerCase()] ?? m);
  return s;
}

function plainText(input, limit = 320) {
  const s = decodeEntities(input)
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > limit ? `${s.slice(0, limit - 1).trimEnd()}…` : s;
}

function tag(block, name) {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i');
  const m = block.match(re);
  return m ? m[1] : '';
}

function attr(block, name, attribute) {
  const re = new RegExp(`<${name}\\b[^>]*\\b${attribute}="([^"]*)"`, 'i');
  const m = block.match(re);
  return m ? decodeEntities(m[1]) : '';
}

function parseDuration(value) {
  const raw = plainText(value, 40);
  if (!raw) return 0;
  if (/^\d+$/.test(raw)) return Number(raw);
  const parts = raw.split(':').map((n) => Number(n) || 0);
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

async function get(url, ua = 'AgentNews/1.0 (+https://agentnews-c5h.pages.dev; media refresh)') {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'user-agent': ua,
        'accept-language': 'en-US,en;q=0.9',
        accept: 'application/rss+xml, application/xml, text/xml, */*',
      },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.text();
  } finally {
    clearTimeout(timer);
  }
}

async function getWithRetry(url, ua) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      return await get(url, ua);
    } catch (error) {
      if (attempt === 2) throw error;
      await new Promise((resolve) => setTimeout(resolve, 4000 * (attempt + 1)));
    }
  }
  throw new Error('unreachable');
}

const isoDate = (value) => {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 10);
};

function parsePodcast(xml, feed) {
  const episodes = [];
  const items = [...xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)];
  for (const [, item] of items) {
    const audio = attr(item, 'enclosure', 'url');
    if (!/^https?:\/\//.test(audio)) continue;
    const title = plainText(tag(item, 'title'), 180);
    if (!title) continue;
    const date = isoDate(plainText(tag(item, 'pubDate'), 60));
    const link = plainText(tag(item, 'link'), 500);
    const guid = plainText(tag(item, 'guid'), 300);
    const summary = plainText(tag(item, 'description') || tag(item, 'content:encoded'));
    const duration =
      parseDuration(tag(item, 'itunes:duration')) || parseDuration(tag(item, 'duration'));
    episodes.push({
      id: guid || audio,
      title,
      date,
      summary,
      duration,
      audio,
      link: /^https?:\/\//.test(link) ? link : '',
    });
  }
  episodes.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return { feed, updated: new Date().toISOString(), episodes: episodes.slice(0, EPISODES_PER_SHOW) };
}

function parseChannel(xml, channel) {
  const items = [];
  const entries = [...xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)];
  for (const [, entry] of entries) {
    const id = plainText(tag(entry, 'yt:videoId'), 40);
    if (!/^[A-Za-z0-9_-]{8,20}$/.test(id)) continue;
    const title = plainText(tag(entry, 'title'), 200);
    if (!title) continue;
    // 频道 RSS 会混入 Shorts：标题堆 hashtag 的条目跳过，保留正片
    if ((title.match(/#/g) ?? []).length >= 2) continue;
    const date = isoDate(plainText(tag(entry, 'published'), 60));
    const summary = plainText(tag(entry, 'media:description'));
    const thumb = attr(entry, 'media:thumbnail', 'url');
    items.push({
      id,
      title,
      channel: channel.name,
      channelSlug: channel.slug,
      date,
      summary,
      thumb: /^https?:\/\//.test(thumb) ? thumb : `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      url: `https://www.youtube.com/watch?v=${id}`,
    });
  }
  return items;
}

function readJson(file) {
  try {
    if (!existsSync(file)) return null;
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeJson(file, value) {
  mkdirSync(OUT_DIR, { recursive: true });
  writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
}

async function refreshPodcasts() {
  const previous = readJson(PODCAST_FILE);
  const shows = { ...(previous?.shows ?? {}) };
  for (const slug of Object.keys(shows)) {
    if (!PODCAST_FEEDS[slug]) delete shows[slug];
  }
  let ok = 0;
  const failed = [];
  await Promise.all(
    Object.entries(PODCAST_FEEDS).map(async ([slug, feed]) => {
      try {
        const xml = await getWithRetry(feed);
        const parsed = parsePodcast(xml, feed);
        if (parsed.episodes.length === 0) throw new Error('no episodes');
        shows[slug] = parsed;
        ok += 1;
      } catch (error) {
        failed.push(`${slug}: ${error.message}`);
      }
    }),
  );
  if (ok === 0) throw new Error('every podcast feed failed');
  writeJson(PODCAST_FILE, { updated: new Date().toISOString(), shows });
  return { ok, failed, episodes: Object.values(shows).reduce((n, s) => n + s.episodes.length, 0) };
}

async function refreshVideos() {
  const previous = readJson(VIDEO_FILE);
  const seen = new Set();
  const items = [];
  const okChannels = new Set();
  let ok = 0;
  const failed = [];
  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
  for (const channel of CHANNELS) {
    try {
      const xml = await getWithRetry(
        `https://www.youtube.com/feeds/videos.xml?channel_id=${channel.id}`,
        UA,
      );
      const parsed = parseChannel(xml, channel).filter((item) => {
        if (seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
      if (parsed.length === 0) throw new Error('no videos');
      items.push(...parsed);
      okChannels.add(channel.slug);
      ok += 1;
    } catch (error) {
      failed.push(`${channel.slug}: ${error.message}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  if (ok === 0 && previous?.items?.length) {
    return { ok: 0, failed, items: previous.items.length, kept: true };
  }
  if (items.length === 0) throw new Error('every video feed failed');
  // 今天失败的频道保留上一次的视频，不让单次 503 把整段内容抹掉
  for (const item of previous?.items ?? []) {
    if (seen.has(item.id) || okChannels.has(item.channelSlug)) continue;
    seen.add(item.id);
    items.push(item);
  }
  items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const fresh = items.slice(0, VIDEOS_TOTAL);
  const channels = CHANNELS.filter((c) => fresh.some((v) => v.channelSlug === c.slug)).map((c) => ({
    slug: c.slug,
    name: c.name,
    count: fresh.filter((v) => v.channelSlug === c.slug).length,
  }));
  writeJson(VIDEO_FILE, { updated: new Date().toISOString(), channels, items: fresh });
  return { ok, failed, items: fresh.length };
}

async function main() {
  const podcast = await refreshPodcasts();
  const video = await refreshVideos();
  console.log(
    `[media] podcasts: ${podcast.ok}/${Object.keys(PODCAST_FEEDS).length} feeds, ${podcast.episodes} episodes`,
  );
  if (podcast.failed.length) console.warn(`[media] podcast failures: ${podcast.failed.join('; ')}`);
  console.log(
    `[media] videos: ${video.ok}/${CHANNELS.length} feeds, ${video.items} items${video.kept ? ' (kept previous)' : ''}`,
  );
  if (video.failed.length) console.warn(`[media] video failures: ${video.failed.join('; ')}`);
}

main().catch((error) => {
  console.error(`[media] refresh failed: ${error.message}`);
  process.exit(1);
});
