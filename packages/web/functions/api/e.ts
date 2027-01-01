/**
 * 第一方事件采集（Pages Function → D1）。隐私：不存 IP/UA/cookie；只存 ts/event/path/agent/session/country/lang/ref/dev/dm/utm/q/t/sd/vid；保留 90 天。
 * 事件：view·compare·out·search·pick·watch·subscribe·badge·share·download·play·stay；see ops/stats.mjs。
 */

import { clip, country, empty, onRequestOptions as opts, tooLarge } from '../_lib';

interface Env { DB: D1Database }
const ALLOWED = new Set(['view', 'compare', 'out', 'search', 'pick', 'watch', 'subscribe', 'badge', 'share', 'download', 'play', 'stay']);
const MAX_BODY_BYTES = 2048;
/** 同一 session 每分钟最多写入的事件数（view 也会被限，避免刷新刷量） */
const MAX_EVENTS_PER_MINUTE = 60;
export const onRequestOptions = opts;
export const onRequestPost = async (ctx: { request: Request; env: Env }): Promise<Response> => {
  try {
    if (tooLarge(ctx.request, MAX_BODY_BYTES)) return empty(413);
    const body = (await ctx.request.json()) as {
      e?: string; p?: string; a?: string; s?: string; l?: string; r?: string; d?: string; u?: string; q?: string; t?: number; sd?: number; dm?: string; v?: string;
    };
    const event = clip(body.e, 20);
    if (!ALLOWED.has(event)) return empty(400);
    const now = Date.now(), session = clip(body.s, 40), stay = event === 'stay';
    // 没有 session 就不写（无法去重、也无法限流）
    if (!session) return empty(204);
    // 单条 SQL 完成限流 + 写入：窗口内超过上限时 SELECT 不产出行，INSERT 自然跳过
    await ctx.env.DB.prepare(
      `INSERT INTO events (ts, event, path, agent, session, country, lang, ref, dev, utm, q, t, sd, dm, vid)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?14, ?15, ?16, ?17
       WHERE (SELECT COUNT(*) FROM events WHERE session = ?5 AND ts >= ?12) < ?13`,
    )
      .bind(
        now, event, clip(body.p, 160), clip(body.a, 60), session, country(ctx.request),
        body.l === 'zh' ? 'zh' : body.l === 'en' ? 'en' : '', clip(body.r, 80),
        ['m', 't', 'd'].includes(body.d ?? '') ? (body.d as string) : '', clip(body.u, 60), clip(body.q, 80),
        now - 60_000, MAX_EVENTS_PER_MINUTE,
        stay ? Math.max(0, Math.min(1_800_000, Math.trunc(Number(body.t) || 0))) : null,
        stay ? Math.max(0, Math.min(100, Math.trunc(Number(body.sd) || 0))) : null,
        clip(body.dm, 32), clip(body.v, 40),
      )
      .run();
    return empty(204);
  } catch {
    // 采集失败不影响页面：永远 204
    return empty(204);
  }
};
