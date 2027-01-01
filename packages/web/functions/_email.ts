/** 发信与退订令牌（Brevo 免费 300 封/天）。Pages 环境变量：BREVO_API_KEY、MAIL_FROM、MAIL_FROM_NAME、UNSUBSCRIBE_SECRET、SITE_URL */
export interface MailEnv {
  BREVO_API_KEY?: string;
  MAIL_FROM?: string;
  MAIL_FROM_NAME?: string;
  UNSUBSCRIBE_SECRET?: string;
  SITE_URL?: string;
}
export const siteOf = (env: MailEnv): string => (env.SITE_URL || 'https://agentnews-c5h.pages.dev').replace(/\/+$/, '');
const TE = new TextEncoder();
const b64url = (bytes: ArrayBuffer): string => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const norm = (email: string): string => email.trim().toLowerCase();
const sign = async (email: string, secret: string): Promise<string> => {
  const key = await crypto.subtle.importKey('raw', TE.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, TE.encode(norm(email))));
};
const same = (a: string, b: string): boolean => {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
};
export const unsubToken = (email: string, secret: string): Promise<string> => sign(email, secret);
export const verifyUnsubToken = async (email: string, token: string, secret: string): Promise<boolean> => !!token && same(await sign(email, secret), token);
export const unsubUrl = async (env: MailEnv, email: string, lang = 'zh'): Promise<string> => {
  if (!env.UNSUBSCRIBE_SECRET) return '';
  const t = await unsubToken(email, env.UNSUBSCRIBE_SECRET);
  return `${siteOf(env)}/api/unsubscribe?e=${encodeURIComponent(norm(email))}&t=${t}${lang === 'en' ? '&l=en' : ''}`;
};
export const escapeHtml = (value: unknown): string => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
export type Mail = { to: string; subject: string; html: string; text: string; unsubscribe?: string };
export const sendBrevo = async (env: MailEnv, mail: Mail): Promise<boolean> => {
  if (!env.BREVO_API_KEY || !env.MAIL_FROM) return false;
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        sender: { email: env.MAIL_FROM, name: env.MAIL_FROM_NAME || 'AgentNews' },
        to: [{ email: mail.to }],
        subject: mail.subject,
        htmlContent: mail.html,
        textContent: mail.text,
        ...(mail.unsubscribe ? { headers: { 'List-Unsubscribe': `<${mail.unsubscribe}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });
    return res.ok;
  } catch {
    return false;
  }
};
export const welcomeMail = (lang: 'zh' | 'en', unsub: string, site: string): { subject: string; html: string; text: string } => {
  const zh = lang === 'zh';
  const base = site.replace(/\/+$/, '');
  const home = `${base}${zh ? '/zh/' : '/'}`;
  const font = "-apple-system,BlinkMacSystemFont,'Segoe UI','PingFang SC','Hiragino Sans GB','Microsoft YaHei',sans-serif";
  const mono = 'ui-monospace,SFMono-Regular,Menlo,Consolas,monospace';
  const subject = zh ? '已订阅 AgentNews 周报' : 'You are subscribed to AgentNews Weekly';
  const intro = zh
    ? '每周一封：谁变了、为什么、你该换吗。3 分钟读完，附本周证据。'
    : 'Every Monday: what moved on the AI agent board, why, and whether you should switch — a 3-minute read with evidence.';
  const items = zh
    ? [['每周榜单变化', '哪些 agent 在上升、哪些新上榜，附分数与形态变化。'], ['3 条精选新闻', '模型、Agent、行业与研究，只留值得读的。'], ['1 篇深度博客', '方法、数据口径与选型判断，帮你读懂分数背后。']]
    : [['Weekly board moves', 'Who is rising, who is new, with score and form context.'], ['3 news picks', 'Models, agents, industry and research — only what is worth reading.'], ['1 field note', 'Methods, data definitions and buying judgment behind the scores.']];
  const rows = items
    .map(([title, body], i) => `<tr><td width="34" valign="top" style="padding:0 0 14px;font-family:${mono};font-size:11px;font-weight:700;color:#c2410c;">0${i + 1}</td><td valign="top" style="padding:0 0 14px;"><div style="font-size:14px;font-weight:600;color:#19101a;">${escapeHtml(title)}</div><div style="margin-top:3px;font-size:12.5px;line-height:1.65;color:#5a4a52;">${escapeHtml(body)}</div></td></tr>`)
    .join('');
  const html = `<!doctype html>
<html lang="${zh ? 'zh-CN' : 'en'}">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${escapeHtml(subject)}</title></head>
<body style="margin:0;padding:0;background:#f5efe6;font-family:${font};color:#19101a;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#f5efe6;">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:#fffaf4;border:1px solid #e6d3c0;border-radius:12px;">
<tr><td style="padding:0;font-size:0;line-height:0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td width="25%" height="4" style="height:4px;background:#ff2d55;font-size:0;line-height:0;">&nbsp;</td><td width="25%" height="4" style="height:4px;background:#ff5a36;font-size:0;line-height:0;">&nbsp;</td><td width="25%" height="4" style="height:4px;background:#ff8a3d;font-size:0;line-height:0;">&nbsp;</td><td width="25%" height="4" style="height:4px;background:#ffb347;font-size:0;line-height:0;">&nbsp;</td></tr></table></td></tr>
<tr><td style="padding:20px 28px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
    <td valign="middle"><img src="${escapeHtml(base)}/icon-192.png" width="26" height="26" alt="AgentNews" style="display:inline-block;vertical-align:middle;border-radius:6px;">&nbsp;&nbsp;<span style="font-family:${mono};font-size:12px;font-weight:700;letter-spacing:.12em;color:#19101a;">AGENTNEWS</span></td>
    <td align="right" valign="middle" style="font-family:${mono};font-size:10px;letter-spacing:.1em;color:#9a8a90;">AI AGENT INDEX</td>
  </tr></table>
</td></tr>
<tr><td style="padding:22px 28px 0;">
  <div style="font-family:${mono};font-size:11px;letter-spacing:.14em;color:#c2410c;text-transform:uppercase;">${zh ? '订阅确认' : 'SUBSCRIPTION CONFIRMED'}</div>
  <h1 style="margin:8px 0 10px;font-size:27px;line-height:1.2;font-weight:700;color:#19101a;">${escapeHtml(subject)}</h1>
  <p style="margin:0 0 18px;font-size:14.5px;line-height:1.7;color:#5a4a52;">${escapeHtml(intro)}</p>
</td></tr>
<tr><td style="padding:0 28px;">
  <a href="${escapeHtml(home)}"><img src="${escapeHtml(base)}/og.png" width="544" alt="${zh ? 'AgentNews · AI Agent Index' : 'AgentNews · The AI Agent Index'}" style="display:block;width:100%;max-width:544px;height:auto;border-radius:10px;border:1px solid #e6d3c0;"></a>
</td></tr>
<tr><td style="padding:22px 28px 0;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${rows}</table>
</td></tr>
<tr><td align="center" style="padding:18px 28px 26px;">
  <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td style="background:#19101a;border-radius:999px;">
    <a href="${escapeHtml(home)}" style="display:inline-block;padding:12px 26px;font-size:13px;font-weight:600;color:#fffaf4;text-decoration:none;">${zh ? '去看本周榜单 →' : 'Browse the board →'}</a>
  </td></tr></table>
</td></tr>
<tr><td style="padding:16px 28px 22px;border-top:1px solid #f0e4d8;">
  <p style="margin:0 0 6px;font-size:11.5px;line-height:1.65;color:#8a7a80;">${zh ? '你收到这封邮件是因为你在 AgentNews 订阅了周报。每周一发信。' : 'You are receiving this because you subscribed to AgentNews Weekly. One email every Monday.'}</p>
  <p style="margin:0;font-size:11.5px;line-height:1.65;color:#8a7a80;">${zh ? '不想继续收到？' : "Don't want these emails?"} <a href="${escapeHtml(unsub)}" style="color:#8a7a80;text-decoration:underline;">${zh ? '一键退订' : 'Unsubscribe in one click'}</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
  const text = zh
    ? `你已订阅 AgentNews 周报。\n\n${intro}\n\n每周内容：\n- 每周榜单变化\n- 3 条精选新闻\n- 1 篇深度博客\n\n现在去看榜单：${home}\n一键退订：${unsub}`
    : `You're subscribed to AgentNews Weekly.\n\n${intro}\n\nEach week:\n- Weekly board moves\n- 3 news picks\n- 1 field note\n\nBrowse now: ${home}\nUnsubscribe in one click: ${unsub}`;
  return { subject, html, text };
};
