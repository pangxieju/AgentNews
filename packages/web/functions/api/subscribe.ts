/**
 * 订阅捕获（Pages Function → D1，可选 webhook 转发）。
 *
 * 隐私口径：
 * - 不存 IP、不存 UA、不设 cookie
 * - 只存：邮箱 / 时间戳 / 来源 / 语言 / 国家（CF 边缘提供）
 * - 首次写入时自动建表（CREATE TABLE IF NOT EXISTS），无需单独迁移
 *
 * 环境变量：
 * - DB                  ：D1 绑定（与 /api/e 共用）。未绑定时返回 503，前端提示稍后再试
 * - SUBSCRIBE_WEBHOOK   ：可选。配置后把订阅转发给邮件服务商（Buttondown / Resend 等）
 */
interface Env {
  DB?: D1Database;
  SUBSCRIBE_WEBHOOK?: string;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MAX_BODY_BYTES = 1024;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.slice(0, n) : '');

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
  });

export const onRequestOptions = async (): Promise<Response> =>
  new Response(null, { status: 204, headers: CORS });

export const onRequestPost = async (ctx: { request: Request; env: Env }): Promise<Response> => {
  try {
    const len = Number(ctx.request.headers.get('content-length') ?? 0);
    if (len > MAX_BODY_BYTES) return json(413, { ok: false });

    const body = (await ctx.request.json()) as {
      email?: string;
      source?: string;
      lang?: string;
    };
    const email = clip(body.email, 254).trim().toLowerCase();
    if (!EMAIL_RE.test(email)) return json(400, { ok: false, reason: 'invalid_email' });

    if (!ctx.env.DB) return json(503, { ok: false, reason: 'not_configured' });

    const country = (ctx.request.headers.get('cf-ipcountry') || '').slice(0, 2);
    const source = clip(body.source, 40);
    const lang = clip(body.lang, 8);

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
      .bind(email, Date.now(), source, lang, country)
      .run();

    // 可选：转发给邮件服务商。失败不影响用户（已落库）
    if (ctx.env.SUBSCRIBE_WEBHOOK) {
      const hook = ctx.env.SUBSCRIBE_WEBHOOK;
      await Promise.race([
        fetch(hook, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ email, source, lang }),
        }).catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 1500)),
      ]);
    }

    return json(202, { ok: true });
  } catch {
    return json(202, { ok: true });
  }
};
