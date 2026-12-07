import type { APIRoute } from 'astro';
import { loadUsage } from '../../lib/data';

/** /data/usage.json —— OpenRouter 用量快照（agent 匹配 + Top Apps + 分类份额） */
export const GET: APIRoute = () => {
  const data = loadUsage();
  return new Response(JSON.stringify(data ?? { error: 'no usage data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
