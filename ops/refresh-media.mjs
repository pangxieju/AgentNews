#!/usr/bin/env node
import { join } from 'node:path';
import { attr, decodeEntities, fetchText, isoDay, ROOT, readJson, tag, writeJson } from './lib/common.mjs';

const OUT_DIR = join(ROOT, 'data', 'media'), PODCAST_FILE = join(OUT_DIR, 'podcasts.json'), VIDEO_FILE = join(OUT_DIR, 'videos.json');
const PODCAST_FEEDS = {
  'latent-space': 'https://podcast.latent.space/feed.xml', 'practical-ai': 'https://feeds.transistor.fm/practical-ai-machine-learning-data-science-llm',
  twiml: 'https://feeds.megaphone.fm/MLN2155636147', mlst: 'https://anchor.fm/s/1e4a0eac/podcast/rss',
  'msr-podcast': 'https://feeds.blubrry.com/feeds/microsoftresearch.xml', 'nvidia-ai-podcast': 'https://feeds.megaphone.fm/nvidiaaipodcast',
  'cognitive-revolution': 'https://feeds.megaphone.fm/RINTP3108857801', 'eye-on-ai': 'https://rss.libsyn.com/shows/123267/destinations/727317.xml',
};
const CHANNELS = [
  { slug: 'anthropic', name: 'Anthropic', id: 'UCrDwWp7EBBv4NwvScIpBDOA' }, { slug: 'openai', name: 'OpenAI', id: 'UCXZCJLdBC09xxGZ6gcdrc6A' },
  { slug: 'deepmind', name: 'Google DeepMind', id: 'UCP7jMXSY2xbc3KCAE0MHQ-A' }, { slug: 'nvidia', name: 'NVIDIA', id: 'UCpmsQ0J0JzKwRZ9xA4tNnnA' },
  { slug: 'latent-space', name: 'Latent Space', id: 'UCvi5jNRoRVm436TVAXet1kQ' }, { slug: 'ai-engineer', name: 'AI Engineer', id: 'UCLKPca3kwwd-B59HNr-_lvA' },
  { slug: 'msr', name: 'Microsoft Research', id: 'UCCb9_Kn8F_Opb3UCGm-lILQ' },
];
const EPISODES_PER_SHOW = 12, VIDEOS_TOTAL = 30, TIMEOUT_MS = 25_000;
const YT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const plainText = (input, limit = 320) => {
  const s = decodeEntities(input).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  return s.length > limit ? `${s.slice(0, limit - 1).trimEnd()}…` : s;
};
const parseDuration = (value) => {
  const raw = plainText(value, 40);
  return /^\d+$/.test(raw) ? Number(raw) : raw.split(':').map((n) => Number(n) || 0).reduce((acc, n) => acc * 60 + n, 0);
};
const fetchFeed = (url, ua, retries = 0) => fetchText(url, { timeoutMs: TIMEOUT_MS, retries, retryDelayMs: 4000, headers: { 'user-agent': ua, 'accept-language': 'en-US,en;q=0.9', accept: 'application/rss+xml, application/xml, text/xml, */*' } });
function parsePodcast(xml, feed) {
  const episodes = [];
  for (const [, item] of xml.matchAll(/<item(?:\s[^>]*)?>([\s\S]*?)<\/item>/gi)) {
    const audio = attr(item, 'enclosure', 'url');
    if (!/^https?:\/\//.test(audio)) continue;
    const title = plainText(tag(item, 'title'), 180);
    if (!title) continue;
    const link = plainText(tag(item, 'link'), 500);
    episodes.push({
      id: plainText(tag(item, 'guid'), 300) || audio, title, date: isoDay(plainText(tag(item, 'pubDate'), 60)),
      summary: plainText(tag(item, 'description') || tag(item, 'content:encoded')),
      duration: parseDuration(tag(item, 'itunes:duration')) || parseDuration(tag(item, 'duration')),
      audio, link: /^https?:\/\//.test(link) ? link : '',
    });
  }
  episodes.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  return { feed, updated: new Date().toISOString(), episodes: episodes.slice(0, EPISODES_PER_SHOW) };
}
function parseChannel(xml, channel) {
  const items = [];
  for (const [, entry] of xml.matchAll(/<entry(?:\s[^>]*)?>([\s\S]*?)<\/entry>/gi)) {
    const id = plainText(tag(entry, 'yt:videoId'), 40);
    if (!/^[A-Za-z0-9_-]{8,20}$/.test(id)) continue;
    const title = plainText(tag(entry, 'title'), 200);
    if (!title || (title.match(/#/g) ?? []).length >= 2) continue;
    const thumb = attr(entry, 'media:thumbnail', 'url');
    items.push({
      id, title, channel: channel.name, channelSlug: channel.slug,
      date: isoDay(plainText(tag(entry, 'published'), 60)), summary: plainText(tag(entry, 'media:description')),
      thumb: /^https?:\/\//.test(thumb) ? thumb : `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
      url: `https://www.youtube.com/watch?v=${id}`,
    });
  }
  return items;
}
async function refreshPodcasts() {
  const shows = { ...((await readJson(PODCAST_FILE))?.shows ?? {}) };
  for (const slug of Object.keys(shows)) if (!PODCAST_FEEDS[slug]) delete shows[slug];
  let ok = 0;
  const failed = [];
  await Promise.all(Object.entries(PODCAST_FEEDS).map(async ([slug, feed]) => {
    try {
      const parsed = parsePodcast(await fetchFeed(feed, 'AgentNews/1.0 (+https://agentnews-c5h.pages.dev; media refresh)', 2), feed);
      if (parsed.episodes.length === 0) throw new Error('no episodes');
      shows[slug] = parsed;
      ok += 1;
    } catch (error) { failed.push(`${slug}: ${error.message}`); }
  }));
  if (ok === 0) throw new Error('every podcast feed failed');
  await writeJson(PODCAST_FILE, { updated: new Date().toISOString(), shows });
  return { ok, failed, episodes: Object.values(shows).reduce((n, s) => n + s.episodes.length, 0) };
}
async function refreshVideos() {
  const previous = await readJson(VIDEO_FILE), seen = new Set(), items = [], okChannels = new Set(), failed = [];
  let ok = 0;
  for (const channel of CHANNELS) {
    try {
      const xml = await fetchFeed(`https://www.youtube.com/feeds/videos.xml?channel_id=${channel.id}`, YT_UA, 2);
      const parsed = parseChannel(xml, channel).filter((item) => !seen.has(item.id) && seen.add(item.id));
      if (parsed.length === 0) throw new Error('no videos');
      items.push(...parsed);
      okChannels.add(channel.slug);
      ok += 1;
    } catch (error) { failed.push(`${channel.slug}: ${error.message}`); }
    await new Promise((resolve) => setTimeout(resolve, 2000));
  }
  if (ok === 0 && previous?.items?.length) return { ok: 0, failed, items: previous.items.length, kept: true };
  if (items.length === 0) throw new Error('every video feed failed');
  for (const item of previous?.items ?? []) {
    if (seen.has(item.id) || okChannels.has(item.channelSlug)) continue;
    seen.add(item.id); items.push(item);
  }
  items.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const fresh = items.slice(0, VIDEOS_TOTAL);
  const channels = CHANNELS.filter((c) => fresh.some((v) => v.channelSlug === c.slug)).map((c) => ({ slug: c.slug, name: c.name, count: fresh.filter((v) => v.channelSlug === c.slug).length }));
  await writeJson(VIDEO_FILE, { updated: new Date().toISOString(), channels, items: fresh });
  return { ok, failed, items: fresh.length };
}
async function main() {
  const podcast = await refreshPodcasts();
  const video = await refreshVideos();
  console.log(`[media] podcasts: ${podcast.ok}/${Object.keys(PODCAST_FEEDS).length} feeds, ${podcast.episodes} episodes`);
  if (podcast.failed.length) console.warn(`[media] podcast failures: ${podcast.failed.join('; ')}`);
  console.log(`[media] videos: ${video.ok}/${CHANNELS.length} feeds, ${video.items} items${video.kept ? ' (kept previous)' : ''}`);
  if (video.failed.length) console.warn(`[media] video failures: ${video.failed.join('; ')}`);
}
main().catch((error) => { console.error(`[media] refresh failed: ${error.message}`); process.exit(1); });
