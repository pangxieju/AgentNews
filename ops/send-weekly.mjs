#!/usr/bin/env node
/**
 * 每周邮件（Brevo 免费 300 封/天，或 --via=agently 走本机 agently-cli 手动发送）。读取 D1 活跃订户 → 生成周报 → 逐封发送（每封独立一键退订链接；Brevo 另带 List-Unsubscribe 头）。
 * 邮件语言按订户订阅时记录的 lang（zh / en）渲染；模板含站点图标、封面图、形态冠军图标与新闻摘要。
 * 用法：node ops/send-weekly.mjs [--dry-run] [--to=you@example.com] [--lang=en] [--limit=50] [--via=brevo|agently]
 * 环境变量：BREVO_API_KEY、MAIL_FROM、MAIL_FROM_NAME（可选）、UNSUBSCRIBE_SECRET、SITE_URL（可选）、
 *           CLOUDFLARE_API_TOKEN、CLOUDFLARE_ACCOUNT_ID、D1_DATABASE_ID（可选，默认按名字查 agentnews_events）
 * 未配置 BREVO_API_KEY / MAIL_FROM / UNSUBSCRIBE_SECRET 时只打印 skipped 并退出 0（不阻断 weekly workflow）。
 */
import { execFile } from 'node:child_process';
import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { arg, beijingDate, loadEnv, ROOT, sleep } from './lib/common.mjs';

loadEnv();
const dry = process.argv.includes('--dry-run');
const via = (arg('via', 'brevo') || 'brevo').toLowerCase();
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

const FORM_ORDER = ['cli', 'ide-plugin', 'ide-app', 'desktop', 'browser', 'framework', 'platform', 'autonomous', 'assistant'];
const FORM_LABEL = {
  cli: ['CLI', 'CLI'],
  'ide-plugin': ['IDE 插件', 'IDE Extension'],
  'ide-app': ['IDE 应用', 'AI IDE'],
  desktop: ['桌面', 'Desktop'],
  browser: ['浏览器', 'Browser'],
  framework: ['框架', 'Framework'],
  platform: ['平台', 'Platform'],
  autonomous: ['自主', 'Autonomous'],
  assistant: ['助手', 'Assistant'],
};
const formName = (f, zh) => (FORM_LABEL[f] ?? [f, f])[zh ? 0 : 1];
const clipText = (v, n) => { const t = String(v ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const rasterIcon = (file) => /\.(png|jpe?g|gif)$/i.test(file || '');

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
  const topMovers = movers.slice(0, 5), topFresh = fresh.slice(0, 3);
  let icons = {};
  try { icons = JSON.parse(await readFile(join(ROOT, 'data', 'icons.json'), 'utf8')); } catch {}
  const iconUrl = (slug) => { const f = icons[slug]?.file; return rasterIcon(f) ? `${site}/icons/${f}` : ''; };
  for (const r of [...topMovers, ...topFresh]) r.iconUrl = iconUrl(r.slug);
  const leaders = [];
  for (const f of FORM_ORDER) {
    const r = (latest.rows || []).find((x) => x.form === f && x.rank_in_form === 1 && x.score != null);
    if (r) leaders.push({ ...r, iconUrl: iconUrl(r.slug) });
  }
  return { latestDate, baseDate: prev?.date || null, movers: topMovers, fresh: topFresh, leaders, news: picked, post, newsMod: news };
}

function compose(lang, data, unsub) {
  const zh = lang === 'zh';
  const date = data.latestDate;
  const base = site;
  const home = `${base}${zh ? '/zh/' : '/'}`;
  const boardUrl = `${base}${zh ? '/zh' : ''}/top/open/all/month/`;
  const agentUrl = (slug) => `${base}${zh ? '/zh' : ''}/agent/${slug}/`;
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif";
  const mono = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
  const news = data.news.map((it) => ({
    title: data.newsMod.newsTitle ? data.newsMod.newsTitle(it, lang) : it.title,
    summary: data.newsMod.newsSummary ? data.newsMod.newsSummary(it, lang) : it.summary || '',
    url: it.url,
    source: it.source,
    date: it.date,
  }));
  const post = data.post
    ? {
        title: data.post.title?.[zh ? 0 : 1] ?? data.post.title?.[0] ?? '',
        excerpt: data.post.excerpt?.[zh ? 0 : 1] ?? data.post.excerpt?.[0] ?? '',
        url: `${base}${zh ? '/zh' : ''}/blog/${data.post.slug}/`,
      }
    : null;
  const subject = zh ? `AgentNews 周报 · ${date} · 本周榜单变化与 3 条新闻` : `AgentNews Weekly · ${date} · board moves and 3 news picks`;
  const preheader = zh
    ? `本周 ${data.movers.length} 个上升、${data.fresh.length} 个新上榜，附 3 条新闻与 1 篇博客。`
    : `${data.movers.length} risers, ${data.fresh.length} new entrants, plus 3 news picks and a field note.`;
  const sectionHead = (label, note) => `<tr><td style="padding:26px 28px 0;"><div style="font-family:${mono};font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#c2410c;">${esc(label)}</div>${note ? `<div style="margin-top:3px;font-size:12px;color:#8a7a80;">${esc(note)}</div>` : ''}</td></tr>`;
  const badge = (r, size = 28) => {
    if (r.iconUrl) return `<img src="${esc(r.iconUrl)}" width="${size}" height="${size}" alt="" style="display:block;width:${size}px;height:${size}px;border-radius:6px;border:1px solid #eadbc9;background:#fff;">`;
    const letter = esc(String(r.name || r.slug || '?').slice(0, 1).toUpperCase());
    return `<div style="width:${size}px;height:${size}px;line-height:${size}px;text-align:center;border-radius:6px;background:#f3e6d8;font-family:${mono};font-size:${Math.round(size * 0.42)}px;font-weight:700;color:#c2410c;">${letter}</div>`;
  };
  const moverRows = data.movers
    .map(
      (r) => `<tr><td width="40" valign="middle" style="padding:0 0 12px;">${badge(r)}</td><td valign="middle" style="padding:0 0 12px;"><a href="${esc(agentUrl(r.slug))}" style="font-size:14px;font-weight:600;color:#19101a;text-decoration:none;">${esc(r.name || r.slug)}</a><span style="font-family:${mono};font-size:10.5px;color:#8a7a80;"> · ${esc(formName(r.form, zh))}</span></td><td align="right" valign="middle" style="padding:0 0 12px;white-space:nowrap;"><span style="font-family:${mono};font-size:12px;font-weight:700;color:#1c7a4e;">↑${esc(r.gain)}</span>&nbsp;&nbsp;<span style="font-family:${mono};font-size:10.5px;color:#8a7a80;">${zh ? '综合分' : 'score'}</span> <b style="font-family:${mono};font-size:13px;color:#19101a;">${esc(r.score ?? '—')}</b></td></tr>`,
    )
    .join('');
  const freshRows = data.fresh
    .map(
      (r) => `<tr><td width="40" valign="middle" style="padding:0 0 12px;">${badge(r)}</td><td valign="middle" style="padding:0 0 12px;"><a href="${esc(agentUrl(r.slug))}" style="font-size:14px;font-weight:600;color:#19101a;text-decoration:none;">${esc(r.name || r.slug)}</a><span style="font-family:${mono};font-size:10.5px;color:#8a7a80;"> · ${esc(formName(r.form, zh))}</span></td><td align="right" valign="middle" style="padding:0 0 12px;white-space:nowrap;"><span style="font-family:${mono};font-size:10px;font-weight:700;letter-spacing:.08em;color:#c2410c;">NEW</span>&nbsp;&nbsp;<b style="font-family:${mono};font-size:13px;color:#19101a;">${esc(r.score ?? '—')}</b></td></tr>`,
    )
    .join('');
  const leaderCells = data.leaders.map(
    (r) => `<td width="50%" valign="middle" style="padding:0 8px 10px 0;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td width="32" valign="middle">${badge(r, 24)}</td><td valign="middle"><a href="${esc(agentUrl(r.slug))}" style="font-size:13px;font-weight:600;color:#19101a;text-decoration:none;">${esc(r.name || r.slug)}</a><div style="font-family:${mono};font-size:10px;color:#8a7a80;">${esc(formName(r.form, zh))} · ${esc(r.score ?? '—')}</div></td></tr></table></td>`,
  );
  const leaderRows = [];
  for (let i = 0; i < leaderCells.length; i += 2) leaderRows.push(`<tr>${leaderCells[i]}${leaderCells[i + 1] ?? '<td width="50%"></td>'}</tr>`);
  const newsRows = news
    .map(
      (n, i) => `<tr><td width="34" valign="top" style="padding:0 0 14px;font-family:${mono};font-size:11px;font-weight:700;color:#c2410c;">0${i + 1}</td><td valign="top" style="padding:0 0 14px;"><a href="${esc(n.url)}" style="font-size:14px;font-weight:600;line-height:1.45;color:#19101a;text-decoration:none;">${esc(n.title)}</a>${n.summary ? `<div style="margin-top:4px;font-size:12.5px;line-height:1.65;color:#5a4a52;">${esc(clipText(n.summary, 140))}</div>` : ''}<div style="margin-top:4px;font-family:${mono};font-size:10.5px;color:#9a8a90;">${esc(n.source)}${n.date ? ` · ${esc(n.date)}` : ''}</div></td></tr>`,
    )
    .join('');
  const blogBlock = post
    ? `<tr><td style="padding:24px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f7efe4;border:1px solid #e6d3c0;border-radius:10px;"><tr><td style="padding:16px 18px;"><div style="font-family:${mono};font-size:10.5px;letter-spacing:.12em;text-transform:uppercase;color:#c2410c;">${zh ? '本周一篇' : 'PICK OF THE WEEK'}</div><a href="${esc(post.url)}" style="display:block;margin-top:6px;font-size:15px;font-weight:700;line-height:1.4;color:#19101a;text-decoration:none;">${esc(post.title)}</a><div style="margin-top:6px;font-size:12.5px;line-height:1.65;color:#5a4a52;">${esc(post.excerpt)}</div><a href="${esc(post.url)}" style="display:inline-block;margin-top:10px;font-size:12px;font-weight:600;color:#c2410c;text-decoration:none;">${zh ? '阅读全文 →' : 'Read the note →'}</a></td></tr></table></td></tr>`
    : '';
  const html = `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f5efe6;font-family:${font};color:#19101a;-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">${esc(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f5efe6;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:#fffaf4;border:1px solid #e6d3c0;border-radius:12px;">
<tr><td style="padding:0;font-size:0;line-height:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="25%" height="4" style="height:4px;background:#ff2d55;font-size:0;line-height:0;">&nbsp;</td><td width="25%" height="4" style="height:4px;background:#ff5a36;font-size:0;line-height:0;">&nbsp;</td><td width="25%" height="4" style="height:4px;background:#ff8a3d;font-size:0;line-height:0;">&nbsp;</td><td width="25%" height="4" style="height:4px;background:#ffb347;font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>
<tr><td style="padding:20px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
<td valign="middle"><img src="${esc(base)}/icon-192.png" width="26" height="26" alt="AgentNews" style="display:inline-block;vertical-align:middle;border-radius:6px;">&nbsp;&nbsp;<span style="font-family:${mono};font-size:12px;font-weight:700;letter-spacing:.12em;color:#19101a;">AGENTNEWS</span></td>
<td align="right" valign="middle" style="font-family:${mono};font-size:10px;letter-spacing:.1em;color:#9a8a90;">${esc(date)}</td>
</tr></table></td></tr>
<tr><td style="padding:22px 28px 0;">
<div style="font-family:${mono};font-size:11px;letter-spacing:.14em;color:#c2410c;text-transform:uppercase;">AI AGENT INDEX · ${zh ? '周报' : 'WEEKLY'}</div>
<h1 style="margin:8px 0 10px;font-size:26px;line-height:1.22;font-weight:700;color:#19101a;">AgentNews ${zh ? '周报' : 'Weekly'} · ${esc(date)}</h1>
<p style="margin:0 0 18px;font-size:14.5px;line-height:1.7;color:#5a4a52;">${zh ? '谁变了、为什么、你该换吗。3 分钟读完，附本周证据。' : 'What moved, why, and whether you should switch — a 3-minute read with evidence.'}</p>
</td></tr>
<tr><td style="padding:0 28px;"><a href="${esc(home)}"><img src="${esc(base)}/og.png" width="544" alt="AgentNews · AI Agent Index" style="display:block;width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #e6d3c0;"></a></td></tr>
${sectionHead(zh ? '本周榜单变化' : 'Board movers', zh ? '近 7 日组内排名上升' : 'Rank gain within form, last 7 days')}
<tr><td style="padding:14px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${moverRows || `<tr><td style="font-size:13px;color:#5a4a52;">${zh ? '本周无明显上升。' : 'No notable risers this week.'}</td></tr>`}</table></td></tr>
${freshRows ? `${sectionHead(zh ? '新上榜' : 'New entrants', zh ? '首次进入评分榜' : 'First time on the scored board')}\n<tr><td style="padding:14px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${freshRows}</table></td></tr>` : ''}
${leaderRows.length ? `${sectionHead(zh ? '形态冠军' : 'Form leaders', zh ? '各形态当前第一名' : 'Current #1 in each form')}\n<tr><td style="padding:14px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${leaderRows.join('')}</table></td></tr>` : ''}
${sectionHead(zh ? '3 条新闻' : '3 news picks', zh ? '模型、Agent、行业与研究' : 'Models, agents, industry and research')}
<tr><td style="padding:14px 28px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${newsRows}</table></td></tr>
${blogBlock}
<tr><td align="center" style="padding:26px 28px 8px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#19101a;border-radius:999px;"><a href="${esc(boardUrl)}" style="display:inline-block;padding:12px 26px;font-size:13px;font-weight:600;color:#fffaf4;text-decoration:none;">${zh ? '看完整榜单 →' : 'Open the full board →'}</a></td></tr></table></td></tr>
<tr><td style="padding:16px 28px 22px;border-top:1px solid #f0e4d8;">
<p style="margin:0 0 6px;font-size:11.5px;line-height:1.65;color:#8a7a80;">${zh ? '你收到这封邮件是因为你在 AgentNews 订阅了周报。每周一发信。' : 'You are receiving this because you subscribed to AgentNews Weekly. One email every Monday.'}</p>
<p style="margin:0;font-size:11.5px;line-height:1.65;color:#8a7a80;">${zh ? '不想继续收到？' : "Don't want these emails?"} <a href="${esc(unsub)}" style="color:#8a7a80;text-decoration:underline;">${zh ? '一键退订' : 'Unsubscribe in one click'}</a> · <a href="${esc(home)}" style="color:#8a7a80;text-decoration:underline;">AgentNews</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  const text = zh
    ? [
        `AgentNews 周报 · ${date}`,
        '',
        '谁变了、为什么、你该换吗。3 分钟读完，附本周证据。',
        '',
        '【本周榜单变化】近 7 日组内排名上升',
        ...(data.movers.length ? data.movers.map((r) => `- ${r.name || r.slug}（${formName(r.form, true)}）↑${r.gain} · 综合分 ${r.score ?? '—'}`) : ['- 本周无明显上升']),
        '',
        ...(data.fresh.length ? ['【新上榜】', ...data.fresh.map((r) => `- ${r.name || r.slug}（${formName(r.form, true)}）`), ''] : []),
        ...(data.leaders.length ? ['【形态冠军】', ...data.leaders.map((r) => `- ${formName(r.form, true)}：${r.name || r.slug}（${r.score ?? '—'}）`), ''] : []),
        '【3 条新闻】',
        ...news.map((n, i) => `${i + 1}. ${n.title}（${n.source}）${n.url}`),
        '',
        ...(post ? [`【本周一篇】${post.title}`, post.excerpt, post.url, ''] : []),
        `看完整榜单：${boardUrl}`,
        `一键退订：${unsub}`,
      ].join('\n')
    : [
        `AgentNews Weekly · ${date}`,
        '',
        'What moved, why, and whether you should switch — a 3-minute read with evidence.',
        '',
        '[Board movers] Rank gain within form, last 7 days',
        ...(data.movers.length ? data.movers.map((r) => `- ${r.name || r.slug} (${formName(r.form, false)}) ↑${r.gain} · score ${r.score ?? '—'}`) : ['- No notable risers this week']),
        '',
        ...(data.fresh.length ? ['[New entrants]', ...data.fresh.map((r) => `- ${r.name || r.slug} (${formName(r.form, false)})`), ''] : []),
        ...(data.leaders.length ? ['[Form leaders]', ...data.leaders.map((r) => `- ${formName(r.form, false)}: ${r.name || r.slug} (${r.score ?? '—'})`), ''] : []),
        '[3 news picks]',
        ...news.map((n, i) => `${i + 1}. ${n.title} (${n.source}) ${n.url}`),
        '',
        ...(post ? [`[Pick of the week] ${post.title}`, post.excerpt, post.url, ''] : []),
        `Full board: ${boardUrl}`,
        `Unsubscribe: ${unsub}`,
      ].join('\n');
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

const execFileP = promisify(execFile);
function agentlyCmd() {
  const roots = [
    process.env.APPDATA && join(process.env.APPDATA, 'npm', 'node_modules'),
    process.env.HOME && join(process.env.HOME, '.npm-global', 'lib', 'node_modules'),
    '/usr/local/lib/node_modules',
    '/usr/lib/node_modules',
  ].filter(Boolean);
  for (const r of roots) {
    const wrapper = join(r, '@tencent-qqmail', 'agently-cli', 'scripts', 'run.js');
    if (existsSync(wrapper)) return { cmd: process.execPath, base: [wrapper] };
  }
  return { cmd: 'agently-cli', base: [] };
}
async function agently(args) {
  const { cmd, base } = agentlyCmd();
  const { stdout } = await execFileP(cmd, [...base, ...args], { encoding: 'utf8', timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
  const start = stdout.indexOf('{');
  const end = stdout.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error(`agently: ${stdout.slice(0, 160)}`);
  return JSON.parse(stdout.slice(start, end + 1));
}
async function sendAgently(mail) {
  const args = ['message', '+send', '--to', mail.to, '--subject', mail.subject, '--body', mail.html, '--body-format', 'html'];
  const first = await agently(args);
  if (!first.ok) throw new Error(`agently: ${first.error?.message || JSON.stringify(first).slice(0, 160)}`);
  if (first.data?.queued) return;
  const token = first.data?.confirmation_token;
  if (!token) throw new Error('agently: missing confirmation_token');
  const second = await agently([...args, '--confirmation-token', token]);
  if (!second.ok || !second.data?.queued) throw new Error(`agently: ${second.error?.message || JSON.stringify(second).slice(0, 160)}`);
}

if (isMain) {
  if (!dry && ((via === 'agently' && !secret) || (via !== 'agently' && (!apiKey || !from || !secret)))) {
    console.log(`[weekly] skipped: 请配置 ${via === 'agently' ? 'UNSUBSCRIBE_SECRET' : 'BREVO_API_KEY / MAIL_FROM / UNSUBSCRIBE_SECRET'} 后重跑`);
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
  const send = via === 'agently' ? sendAgently : sendBrevo;
  let ok = 0, fail = 0;
  for (const [i, s] of targets.entries()) {
    const unsub = unsubOf(s.email, s.lang);
    const mail = compose(s.lang, data, unsub);
    if (dry) {
      if (i === 0) console.log(`[weekly] dry-run via=${via} lang=${s.lang} date=${data.latestDate} targets=${targets.length} html=${mail.html.length}B\nsubject: ${mail.subject}\n\n${mail.text}\n`);
      continue;
    }
    try {
      await send({ to: s.email, ...mail });
      ok++;
      console.log(`  ✓ ${s.email} (${s.lang})`);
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
