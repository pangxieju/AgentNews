import type { APIRoute } from 'astro';
import { loadPrompts } from '../../lib/data';

/** /data/prompts.json —— Phistory 系统提示词档案索引（只含元数据与链接） */
export const GET: APIRoute = () => {
  const data = loadPrompts();
  return new Response(JSON.stringify(data ?? { error: 'no prompt data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
