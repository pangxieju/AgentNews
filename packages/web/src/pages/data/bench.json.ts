import type { APIRoute } from 'astro';
import { loadBench } from '../../lib/data';

/** /data/bench.json —— 实测能力原始数据（trial 聚合后的榜单，供下载/二次分析） */
export const GET: APIRoute = () => {
  const data = loadBench();
  return new Response(JSON.stringify(data ?? { error: 'no benchmark data' }, null, 2), {
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
};
