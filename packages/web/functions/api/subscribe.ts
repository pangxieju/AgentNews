/**
 * 订阅捕获（Pages Function → D1，可选 webhook 转发）。隐私：不存 IP/UA/cookie；只存 email/ts/source/lang/country；首次写入自动建表。
 * 环境变量：DB（未绑定返回 503）、SUBSCRIBE_WEBHOOK（可选，转发给邮件服务商）。
 */

import { clip, country, json, onRequestOptions as opts, tooLarge } from '../_lib';

interface Env { DB?: D1Database; SUBSCRIBE_WEBHOOK?: string }
const MAX_BODY_BYTES = 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const onRequestOptions = opts;
export const onRequestPost = async (ctx: { request: Request; env: Env }): Promise<Response> => {
  try {
    if (tooLarge(ctx.request, MAX_BODY_BYTES)) return json(413, { ok: false });
    const body = (await ctx.request.json()) as { email?: string; source?: string; lang?: string };
    const email = clip(body.email, 254).trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return json(400, { ok: false, reason: 'invalid_email' });
    if (!ctx.env.DB) return json(503, { ok: false, reason: 'not_configured' });
    const source = clip(body.source, 40), lang = clip(body.lang, 8);
    await ctx.env.DB.prepare(
      `CREATE TABLE IF NOT EXISTS subscribers (
         email TEXT PRIMARY KEY,
         ts INTEGER NOT NULL,
         source TEXT,
         lang TEXT,
         country TEXT
       )`,
    ).run();
    await ctx.env.DB.prepare(
      `INSERT OR IGNORE INTO subscribers (email, ts, source, lang, country) VALUES (?1, ?2, ?3, ?4, ?5)`,
    )
      .bind(email, Date.now(), source, lang, country(ctx.request))
      .run();
    // 可选：转发给邮件服务商。失败不影响用户（已落库）
    if (ctx.env.SUBSCRIBE_WEBHOOK) {
      const hook = ctx.env.SUBSCRIBE_WEBHOOK;
      await Promise.race([
        fetch(hook, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, source, lang }) }).catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    }
    return json(202, { ok: true });
  } catch {
    return json(202, { ok: true });
  }
};
