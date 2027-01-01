#!/usr/bin/env node
/**
 * 每周邮件（Brevo 免费 300 封/天）。读取 D1 活跃订户 → 生成周报 → 逐封发送（每封独立一键退订链接 + List-Unsubscribe 头）。
 * 用法：node ops/send-weekly.mjs [--dry-run] [--to=you@example.com] [--lang=en] [--limit=50]
 * 环境变量：BREVO_API_KEY、MAIL_FROM、MAIL_FROM_NAME（可选）、UNSUBSCRIBE_SECRET、SITE_URL（可选）、
 *           CLOUDFLARE_API_TOKEN、CLOUDFLARE_ACCOUNT_ID、D1_DATABASE_ID（可选，默认按名字查 agentnews_events）
 * 未配置 BREVO_API_KEY / MAIL_FROM / UNSUBSCRIBE_SECRET 时只打印 skipped 并退出 0（不阻断 weekly workflow）。
 */
import { createHmac } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { arg, beijingDate, loadEnv, ROOT, sleep } from './lib/common.mjs';

loadEnv();
const dry = process.argv.includes('--dry-run');
const to = arg('to', '');
const toLang = arg('lang', 'zh') === 'en' ? 'en' : 'zh';
const limit = Number.parseInt(arg('limit', '0'), 10);
const apiKey = process.env.BREVO_API_KEY || '';
const from = process.env.MAIL_FROM || '';
const fromName = process.env.MAIL_FROM_NAME || 'AgentNews';
const secret = process.env.UNSUBSCRIBE_SECRET || '';
const site = (process.env.SITE_URL || 'https://agentnews-c5h.pages.dev').replace(/\/+$/, '');
const cfToken = process.env.CLOUDFLARE_API_TOKEN || '';
const cfAccount = process.env.CLOUDFLARE_ACCOUNT_ID || '';
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
const isMain = !!process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'));

const tokenOf = (email, s = secret || 'preview-secret') => createHmac('sha256', s).update(email.trim().toLowerCase()).digest('base64url');
const unsubOf = (email, lang) => `${site}/api/unsubscribe?e=${encodeURIComponent(email.trim().toLowerCase())}&t=${tokenOf(email)}${lang === 'en' ? '&l=en' : ''}`;

async function digestData() {
  const news = await import(pathToFileURL(join(ROOT, 'packages/web/src/lib/news.ts')).href);
  const blog = await import(pathToFileURL(join(ROOT, 'packages/web/src/lib/blog.ts')).href);
  const feed = news.loadNews();
  const seen = new Set();
  const picked = [];
  for (const it of [...feed.items.filter((i) => i.curated), ...(news.featuredNews ? news.featuredNews(feed.items) : []), ...feed.items]) {
    if (!it?.url || seen.has(it.url)) continue;
    seen.add(it.url);
    picked.push(it);
    if (picked.length === 3) break;
  }
  const post = [...(blog.BLOG_POSTS || [])].sort((a, b) => String(b.date).localeCompare(String(a.date)))[0] ?? null;
  const dir = join(ROOT, 'data', 'scores');
  const files = (await readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  const latestFile = files[files.length - 1];
  if (!latestFile) throw new Error('no score snapshot found');
  const latest = JSON.parse(await readFile(join(dir, latestFile), 'utf8'));
  const latestDate = latest.date || latestFile.slice(0, 10);
  const d = new Date(`${latestDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 7);
  const target = d.toISOString().slice(0, 10);
  const baseFile = [...files].reverse().find((f) => f.slice(0, 10) <= target);
  const prev = baseFile ? JSON.parse(await readFile(join(dir, baseFile), 'utf8')) : null;
  const prevBy = new Map((prev?.rows || []).map((r) => [r.slug, r]));
  const movers = [], fresh = [];
  for (const r of latest.rows || []) {
    const p = prevBy.get(r.slug);
    if (!p) {
      if (r.score != null) fresh.push(r);
    } else if (p.rank_in_form != null && r.rank_in_form != null && p.rank_in_form > r.rank_in_form) {
      movers.push({ ...r, gain: p.rank_in_form - r.rank_in_form });
    }
  }
  movers.sort((a, b) => b.gain - a.gain || (b.score ?? 0) - (a.score ?? 0));
  fresh.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  return { latestDate, baseDate: prev?.date || null, movers: movers.slice(0, 5), fresh: fresh.slice(0, 3), news: picked, post, newsMod: news };
}

function compose(lang, data, unsub) {
  const zh = lang === 'zh';
  const date = data.latestDate;
  const news = data.news.map((it) => ({
    title: data.newsMod.newsTitle ? data.newsMod.newsTitle(it, lang) : it.title,
    summary: data.newsMod.newsSummary ? data.newsMod.newsSummary(it, lang) : it.summary || '',
    url: it.url,
    source: it.source,
  }));
  const post = data.post
    ? {
        title: data.post.title?.[zh ? 0 : 1] ?? data.post.title?.[0] ?? '',
        excerpt: data.post.excerpt?.[zh ? 0 : 1] ?? data.post.excerpt?.[0] ?? '',
        url: `${site}${zh ? '/zh' : ''}/blog/${data.post.slug}/`,
      }
    : null;
  const boardUrl = `${site}${zh ? '/zh' : ''}/top/open/all/month/`;
  const subject = zh ? `AgentNews 周报 · ${date} · 本周榜单变化与 3 条新闻` : `AgentNews Weekly · ${date} · board moves and 3 news picks`;
  const moverRows = data.movers
    .map((r) => `<li><b>${esc(r.name || r.slug)}</b> <span style="color:#6b5a66">(${esc(r.form)})</span> — ↑${r.gain} · ${zh ? '综合分' : 'score'} ${esc(r.score ?? '—')}</li>`)
    .join('');
  const freshRows = data.fresh.map((r) => `<li><b>${esc(r.name || r.slug)}</b> <span style="color:#6b5a66">(${esc(r.form)})</span></li>`).join('');
  const newsRows = news.map((n) => `<li><a href="${esc(n.url)}" style="color:#c2410c">${esc(n.title)}</a><br><span style="color:#6b5a66;font-size:12px">${esc(n.source)}</span></li>`).join('');
  const blogBlock = post
    ? `<h2 style="font-size:15px;margin:22px 0 8px">${zh ? '本周一篇' : 'Pick of the week'}</h2><p style="margin:0 0 6px"><a href="${esc(post.url)}" style="color:#c2410c">${esc(post.title)}</a></p><p style="margin:0 0 8px;color:#453348">${esc(post.excerpt)}</p>`
    : '';
  const text = zh
    ? [`AgentNews 周报 · ${date}`, '', '榜单变化（近 7 日组内排名上升）:', ...(data.movers.map((r) => `- ${r.name || r.slug} (${r.form}) ↑${r.gain} · 综合分 ${r.score ?? '—'}`)||[]), data.movers.length ? '' : '- 本周无明显上升', '', '新上榜:', ...(data.fresh.map((r) => `- ${r.name || r.slug} (${r.form})`)), '', '3 条新闻:', ...news.map((n) => `- ${n.title} (${n.source}) ${n.url}`), '', post ? `本周博客: ${post.title} ${post.url}` : '', '', `看完整榜单: ${boardUrl}`, `一键退订: ${unsub}`].filter((l) => l !== undefined).join('\n')
    : [`AgentNews Weekly · ${date}`, '', 'Board movers (rank gain within form, last 7 days):', ...(data.movers.map((r) => `- ${r.name || r.slug} (${r.form}) ↑${r.gain} · score ${r.score ?? '—'}`)), data.movers.length ? '' : '- No notable risers this week', '', 'New entrants:', ...(data.fresh.map((r) => `- ${r.name || r.slug} (${r.form})`)), '', '3 news picks:', ...news.map((n) => `- ${n.title} (${n.source}) ${n.url}`), '', post ? `From the blog: ${post.title} ${post.url}` : '', '', `Full board: ${boardUrl}`, `Unsubscribe: ${unsub}`].join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#f7eee3;color:#19101a;font-family:system-ui,-apple-system,'Segoe UI',sans-serif"><div style="max-width:600px;margin:0 auto;background:#fffaf4;border:1px solid #e6d3c0;padding:24px"><h1 style="margin:0 0 4px;font-size:20px">AgentNews ${zh ? '周报' : 'Weekly'} · ${esc(date)}</h1><p style="margin:0 0 16px;color:#453348">${zh ? '谁变了、为什么、你该换吗。3 分钟读完，附本周证据。' : 'What moved, why, and whether you should switch — a 3-minute read with evidence.'}</p><h2 style="font-size:15px;margin:22px 0 8px">${zh ? '本周榜单变化' : 'Board movers'}</h2><ul style="margin:0;padding-left:20px;line-height:1.8">${moverRows || `<li>${zh ? '本周无明显上升' : 'No notable risers this week'}</li>`}</ul>${freshRows ? `<h2 style="font-size:15px;margin:22px 0 8px">${zh ? '新上榜' : 'New entrants'}</h2><ul style="margin:0;padding-left:20px;line-height:1.8">${freshRows}</ul>` : ''}<h2 style="font-size:15px;margin:22px 0 8px">${zh ? '3 条新闻' : '3 news picks'}</h2><ul style="margin:0;padding-left:20px;line-height:1.7">${newsRows}</ul>${blogBlock}<p style="margin:24px 0 0"><a href="${esc(boardUrl)}" style="color:#c2410c;font-weight:600">${zh ? '看完整榜单 →' : 'Open the full board →'}</a></p><p style="margin:24px 0 0;font-size:12px;color:#6b5a66">${zh ? '你收到这封邮件是因为订阅了 AgentNews 周报。' : 'You are receiving this because you subscribed to AgentNews Weekly.'} <a href="${esc(unsub)}" style="color:#6b5a66">${zh ? '一键退订' : 'Unsubscribe in one click'}</a>.</p></div></body></html>`;
  return { subject, html, text, unsub };
}

async function cf(pathname, init = {}) {
  const res = await fetch(`https://api.cloudflare.com/client/v4${pathname}`, {
    ...init,
    headers: { Authorization: `Bearer ${cfToken}`, 'content-type': 'application/json', ...(init.headers || {}) },
    signal: AbortSignal.timeout(15000),
  });
  const j = await res.json();
  if (!j.success) throw new Error(`cloudflare: ${JSON.stringify(j.errors).slice(0, 200)}`);
  return j.result;
}
async function activeSubscribers() {
  if (!cfToken || !cfAccount) throw new Error('need CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID to read D1');
  let dbId = process.env.D1_DATABASE_ID || '';
  if (!dbId) {
    const dbs = await cf(`/accounts/${cfAccount}/d1/database?name=agentnews_events`);
    dbId = (dbs || []).find((d) => d.name === 'agentnews_events')?.uuid || (dbs || [])[0]?.uuid || '';
  }
  if (!dbId) throw new Error('D1 database agentnews_events not found');
  const out = await cf(`/accounts/${cfAccount}/d1/database/${dbId}/query`, {
    method: 'POST',
    body: JSON.stringify({ sql: 'SELECT email, lang FROM subscribers WHERE unsubscribed_at IS NULL ORDER BY ts DESC', params: [] }),
  });
  return (out?.[0]?.results || []).map((r) => ({ email: r.email, lang: r.lang === 'en' ? 'en' : 'zh' }));
}

async function sendBrevo(mail) {
  const res = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: { 'api-key': apiKey, 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify({
      sender: { email: from, name: fromName },
      to: [{ email: mail.to }],
      subject: mail.subject,
      htmlContent: mail.html,
      textContent: mail.text,
      headers: { 'List-Unsubscribe': `<${mail.unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`brevo ${res.status}: ${(await res.text()).slice(0, 160)}`);
}

if (isMain) {
  if (!dry && (!apiKey || !from || !secret)) {
    console.log('[weekly] skipped: 请配置 BREVO_API_KEY / MAIL_FROM / UNSUBSCRIBE_SECRET 后重跑');
    process.exit(0);
  }
  const data = await digestData();
  let targets;
  if (to) targets = [{ email: to, lang: toLang }];
  else if (cfToken && cfAccount) targets = await activeSubscribers();
  else if (dry) targets = [{ email: 'preview@example.com', lang: toLang }];
  else {
    console.log('[weekly] skipped: 缺少 CLOUDFLARE_API_TOKEN / CLOUDFLARE_ACCOUNT_ID 无法读取订户');
    process.exit(0);
  }
  if (limit > 0) targets = targets.slice(0, limit);
  if (!targets.length) {
    console.log('[weekly] no active subscribers');
    process.exit(0);
  }
  let ok = 0, fail = 0;
  for (const [i, s] of targets.entries()) {
    const unsub = unsubOf(s.email, s.lang);
    const mail = compose(s.lang, data, unsub);
    if (dry) {
      if (i === 0) console.log(`[weekly] dry-run date=${data.latestDate} targets=${targets.length}\nsubject: ${mail.subject}\n\n${mail.text}\n`);
      continue;
    }
    try {
      await sendBrevo({ to: s.email, ...mail });
      ok++;
      console.log(`  ✓ ${s.email}`);
    } catch (e) {
      fail++;
      console.error(`  ✗ ${s.email}: ${e instanceof Error ? e.message : e}`);
    }
    if (i < targets.length - 1) await sleep(150);
  }
  if (!dry) {
    console.log(`[weekly] ${beijingDate()} sent ok=${ok} fail=${fail} total=${targets.length}`);
    if (fail && !ok) process.exit(1);
  }
}

export { activeSubscribers, compose, digestData, tokenOf, unsubOf };
