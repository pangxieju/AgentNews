/**
 * 订阅捕获（Pages Function → D1，可选 webhook 转发 + Brevo 确认邮件）。隐私：不存 IP/UA/cookie；只存 email/ts/source/lang/country/unsubscribed_at；首次写入自动建表。
 * 环境变量：DB（未绑定返回 503）、SUBSCRIBE_WEBHOOK（可选）、BREVO_API_KEY / MAIL_FROM / UNSUBSCRIBE_SECRET（发确认邮件与退订链接，未配置则只入库）。
 */

import { type MailEnv, sendBrevo, siteOf, unsubUrl, welcomeMail } from '../_email';
import { clip, country, json, onRequestOptions as opts, tooLarge } from '../_lib';

interface Env extends MailEnv {
  DB?: D1Database;
  SUBSCRIBE_WEBHOOK?: string;
}
const MAX_BODY_BYTES = 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CREATE_SQL = `CREATE TABLE IF NOT EXISTS subscribers (
  email TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  source TEXT,
  lang TEXT,
  country TEXT,
  unsubscribed_at INTEGER
)`;
export const onRequestOptions = opts;
export const onRequestPost = async (ctx: { request: Request; env: Env }): Promise<Response> => {
  if (tooLarge(ctx.request, MAX_BODY_BYTES)) return json(413, { ok: false });
  let body: { email?: string; source?: string; lang?: string };
  try {
    body = (await ctx.request.json()) as { email?: string; source?: string; lang?: string };
  } catch {
    return json(400, { ok: false, reason: 'bad_request' });
  }
  const email = clip(body.email, 254).trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return json(400, { ok: false, reason: 'invalid_email' });
  if (!ctx.env.DB) return json(503, { ok: false, reason: 'not_configured' });
  const source = clip(body.source, 40);
  const lang = clip(body.lang, 8) === 'en' ? 'en' : 'zh';
  try {
    await ctx.env.DB.prepare(CREATE_SQL).run();
    const prev = await ctx.env.DB.prepare('SELECT unsubscribed_at FROM subscribers WHERE email = ?1')
      .bind(email)
      .first<{ unsubscribed_at: number | null }>();
    await ctx.env.DB.prepare(
      `INSERT INTO subscribers (email, ts, source, lang, country, unsubscribed_at) VALUES (?1, ?2, ?3, ?4, ?5, NULL)
       ON CONFLICT(email) DO UPDATE SET ts = excluded.ts, source = excluded.source, lang = excluded.lang, country = excluded.country, unsubscribed_at = NULL`,
    )
      .bind(email, Date.now(), source, lang, country(ctx.request))
      .run();
    // 欢迎/确认邮件：仅新订阅或退订后重新订阅时发；失败不影响入库
    if ((!prev || prev.unsubscribed_at != null) && ctx.env.UNSUBSCRIBE_SECRET) {
      try {
        const unsub = await unsubUrl(ctx.env, email, lang);
        if (unsub) await sendBrevo(ctx.env, { to: email, ...welcomeMail(lang, unsub, siteOf(ctx.env)), unsubscribe: unsub });
      } catch {}
    }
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
    return json(500, { ok: false, reason: 'server_error' });
  }
};
