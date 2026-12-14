/**
 * 第一方事件采集（Pages Function → D1）。
 *
 * 隐私口径：
 * - 不存 IP、不存 UA、不设 cookie；session 是 sessionStorage 里的随机串
 * - 只存：时间戳 / 事件名 / 页面路径 / agent slug / 匿名 session / 国家（CF 边缘提供）
 *   + 页面语言 / 来源 host / 设备档位 / 活动来源 / 搜索词（见下）
 * - 保留 90 天（清理见 ops/stats.mjs 的 purge 说明）
 *
 * 事件：
 * - view      页面浏览（每页一次）
 * - compare   对比器里选满 ≥2 个候选
 * - out       外链点击（官网 / 安装 / 商店）
 * - search    搜索选中（agent slug 记在 a）
 * - pick      首页选型器完成一次跳转
 * - watch     关注（加入技术栈）
 * - subscribe 订阅成功（由前端在 /api/subscribe 成功后补记）
 * - badge     复制徽章
 * - share     复制对比链接（带上 A/B/C 候选）
 * - download  数据下载
 * - play      站内播放（播客单集 / 视频，agent 记 show slug 或 video id）
 * - stay      页面停留（页面离开 / 切换时上报：t 可见时长毫秒，sd 最大滚动深度 %）
 *
 * 流量维度（2026-12-14 起）：
 * - lang 页面语言（zh/en）
 * - ref  外部来源域名（只看 host，不含完整 URL）
 * - dev  设备档位（m 手机 / t 平板 / d 桌面，按视口宽度）
 * - dm   设备型号 / 系统（iPhone、Pixel 8、Samsung Galaxy、Windows…）
 * - utm  活动来源（utm_source/utm_medium）
 * - q    搜索词（仅 search 事件）
 * - vid  匿名访客随机串（localStorage，用于独立访客与回访）
 * - t / sd  停留毫秒 / 最大滚动深度（仅 stay 事件）
 *
 * 这些事件用于计算北极星「每周决策会话」= 有 compare 或 out 的独立 session；
 * 新事件先落库，口径扩展在 ops/stats.mjs 里逐步纳入。
 */
interface Env {
  DB: D1Database;
}

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const ALLOWED = new Set([
  'view',
  'compare',
  'out',
  'search',
  'pick',
  'watch',
  'subscribe',
  'badge',
  'share',
  'download',
  'play',
  'stay',
]);

/** 单次请求体上限：正常事件 < 400B，超过直接丢弃（防刷） */
const MAX_BODY_BYTES = 2048;
/** 同一 session 每分钟最多写入的事件数（view 也会被限，避免刷新刷量） */
const MAX_EVENTS_PER_MINUTE = 60;

const clip = (v: unknown, n: number): string =>
  typeof v === 'string' ? v.slice(0, n) : '';

export const onRequestOptions = async (): Promise<Response> =>
  new Response(null, { status: 204, headers: CORS });

export const onRequestPost = async (ctx: { request: Request; env: Env }): Promise<Response> => {
  try {
    const len = Number(ctx.request.headers.get('content-length') ?? 0);
    if (len > MAX_BODY_BYTES) return new Response(null, { status: 413, headers: CORS });

    const body = (await ctx.request.json()) as {
      e?: string;
      p?: string;
      a?: string;
      s?: string;
      l?: string;
      r?: string;
      d?: string;
      u?: string;
      q?: string;
      t?: number;
      sd?: number;
      dm?: string;
      v?: string;
    };
    const event = clip(body.e, 20);
    if (!ALLOWED.has(event)) {
      return new Response(null, { status: 400, headers: CORS });
    }
    const country = (ctx.request.headers.get('cf-ipcountry') || '').slice(0, 2);
    const now = Date.now();
    const session = clip(body.s, 40);
    const path = clip(body.p, 160);
    const agent = clip(body.a, 60);
    const lang = body.l === 'zh' ? 'zh' : body.l === 'en' ? 'en' : '';
    const ref = clip(body.r, 80);
    const device = ['m', 't', 'd'].includes(body.d ?? '') ? (body.d as string) : '';
    const utm = clip(body.u, 60);
    const q = clip(body.q, 80);
    const model = clip(body.dm, 32);
    const visitor = clip(body.v, 40);
    const stayMs =
      event === 'stay' ? Math.max(0, Math.min(1_800_000, Math.trunc(Number(body.t) || 0))) : null;
    const scroll =
      event === 'stay' ? Math.max(0, Math.min(100, Math.trunc(Number(body.sd) || 0))) : null;

    if (!session) {
      // 没有 session 就不写（无法去重、也无法限流）
      return new Response(null, { status: 204, headers: CORS });
    }

    // 单条 SQL 完成限流 + 写入：窗口内超过上限时 SELECT 不产出行，INSERT 自然跳过
    await ctx.env.DB.prepare(
      `INSERT INTO events (ts, event, path, agent, session, country, lang, ref, dev, utm, q, t, sd, dm, vid)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?14, ?15, ?16, ?17
       WHERE (SELECT COUNT(*) FROM events WHERE session = ?5 AND ts >= ?12) < ?13`,
    )
      .bind(
        now,
        event,
        path,
        agent,
        session,
        country,
        lang,
        ref,
        device,
        utm,
        q,
        now - 60_000,
        MAX_EVENTS_PER_MINUTE,
        stayMs,
        scroll,
        model,
        visitor,
      )
      .run();

    return new Response(null, { status: 204, headers: CORS });
  } catch {
    // 采集失败不影响页面：永远 204
    return new Response(null, { status: 204, headers: CORS });
  }
};
