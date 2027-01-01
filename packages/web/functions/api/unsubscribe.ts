/** 一键退订（GET 链接页 / POST RFC 8058 List-Unsubscribe-Post）。签名：HMAC-SHA256(email, UNSUBSCRIBE_SECRET) */

import { escapeHtml, type MailEnv, siteOf, verifyUnsubToken } from '../_email';
import { onRequestOptions as opts } from '../_lib';

interface Env extends MailEnv {
  DB?: D1Database;
}
const NO_STORE = { 'cache-control': 'no-store', 'x-robots-tag': 'noindex, nofollow', 'referrer-policy': 'no-referrer' };
const page = (lang: 'zh' | 'en', ok: boolean, site: string): string => {
  const title = ok ? (lang === 'en' ? 'Unsubscribed' : '已退订') : lang === 'en' ? 'Invalid link' : '链接无效';
  const body = ok
    ? lang === 'en'
      ? 'You will not receive AgentNews Weekly anymore. Changed your mind? Subscribe again on the site.'
      : '你不会再收到 AgentNews 周报。改变主意可以随时回站点重新订阅。'
    : lang === 'en'
      ? 'This unsubscribe link is invalid or expired.'
      : '退订链接无效或已损坏。';
  const home = lang === 'en' ? 'Back to AgentNews' : '返回 AgentNews';
  return `<!doctype html><html lang="${lang === 'en' ? 'en' : 'zh-CN'}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>${title} · AgentNews</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f7eee3;color:#19101a;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;padding:24px}main{max-width:460px;background:#fffaf4;border:1px solid #e6d3c0;padding:28px}h1{margin:0 0 10px;font-size:22px}p{margin:0 0 18px;line-height:1.65;color:#453348}a{color:#c2410c;font-weight:600}</style></head><body><main><h1>${title}</h1><p>${body}</p><a href="${escapeHtml(site)}/">${home}</a></main></body></html>`;
};
const params = (request: Request) => {
  const url = new URL(request.url);
  return {
    email: (url.searchParams.get('e') || '').trim().toLowerCase(),
    token: url.searchParams.get('t') || '',
    lang: (url.searchParams.get('l') === 'en' ? 'en' : 'zh') as 'zh' | 'en',
  };
};
const unsubscribe = async (ctx: { request: Request; env: Env }, html: boolean): Promise<Response> => {
  const { email, token, lang } = params(ctx.request);
  const site = siteOf(ctx.env);
  if (!ctx.env.DB || !ctx.env.UNSUBSCRIBE_SECRET) {
    return new Response(html ? page(lang, false, site) : 'service unavailable', {
      status: 503,
      headers: { 'content-type': html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', ...NO_STORE },
    });
  }
  if (!email || !(await verifyUnsubToken(email, token, ctx.env.UNSUBSCRIBE_SECRET))) {
    return new Response(html ? page(lang, false, site) : 'invalid token', {
      status: 400,
      headers: { 'content-type': html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', ...NO_STORE },
    });
  }
  try {
    await ctx.env.DB.prepare('UPDATE subscribers SET unsubscribed_at = COALESCE(unsubscribed_at, ?1) WHERE email = ?2')
      .bind(Date.now(), email)
      .run();
  } catch {
    return new Response(html ? page(lang, false, site) : 'server error', {
      status: 500,
      headers: { 'content-type': html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', ...NO_STORE },
    });
  }
  return new Response(html ? page(lang, true, site) : 'OK', {
    status: 200,
    headers: { 'content-type': html ? 'text/html; charset=utf-8' : 'text/plain; charset=utf-8', ...NO_STORE },
  });
};
export const onRequestOptions = opts;
export const onRequestGet = (ctx: { request: Request; env: Env }): Promise<Response> => unsubscribe(ctx, true);
export const onRequestPost = (ctx: { request: Request; env: Env }): Promise<Response> => unsubscribe(ctx, false);
