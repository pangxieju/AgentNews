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
  if (lang === 'en') {
    const text = `You're subscribed to AgentNews Weekly.\n\nEvery Monday: what moved on the AI agent board, why, and whether you should switch — 3-minute read with evidence.\n\nBrowse now: ${site}\nManage / unsubscribe: ${unsub}`;
    return {
      subject: 'You are subscribed to AgentNews Weekly',
      html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f7eee3;color:#19101a;font-family:system-ui,-apple-system,'Segoe UI',sans-serif"><div style="max-width:560px;margin:0 auto;background:#fffaf4;border:1px solid #e6d3c0;padding:24px"><h1 style="margin:0 0 12px;font-size:20px">You're subscribed to AgentNews Weekly</h1><p style="margin:0 0 12px;line-height:1.6">Every Monday: what moved on the AI agent board, why, and whether you should switch — a 3-minute read with evidence.</p><p style="margin:0 0 20px"><a href="${escapeHtml(site)}" style="color:#c2410c">Browse the board →</a></p><p style="margin:0;font-size:12px;color:#6b5a66">Don't want these emails? <a href="${escapeHtml(unsub)}" style="color:#6b5a66">Unsubscribe in one click</a>.</p></div></body></html>`,
      text,
    };
  }
  const text = `你已订阅 AgentNews 周报。\n\n每周一封：谁变了、为什么、你该换吗。3 分钟读完，附本周证据。\n\n现在去看榜单：${site}\n管理订阅 / 一键退订：${unsub}`;
  return {
    subject: '已订阅 AgentNews 周报',
    html: `<!doctype html><html><body style="margin:0;padding:24px;background:#f7eee3;color:#19101a;font-family:system-ui,-apple-system,'Segoe UI',sans-serif"><div style="max-width:560px;margin:0 auto;background:#fffaf4;border:1px solid #e6d3c0;padding:24px"><h1 style="margin:0 0 12px;font-size:20px">已订阅 AgentNews 周报</h1><p style="margin:0 0 12px;line-height:1.6">每周一封：谁变了、为什么、你该换吗。3 分钟读完，附本周证据。</p><p style="margin:0 0 20px"><a href="${escapeHtml(site)}" style="color:#c2410c">去看本周榜单 →</a></p><p style="margin:0;font-size:12px;color:#6b5a66">不想继续收到？<a href="${escapeHtml(unsub)}" style="color:#6b5a66">一键退订</a>。</p></div></body></html>`,
    text,
  };
};
