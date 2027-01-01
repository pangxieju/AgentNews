/** 共享工具：CORS / JSON / 限长 / 国家（供 api/e.ts、api/subscribe.ts 使用） */
export const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
export const clip = (v: unknown, n: number): string => (typeof v === 'string' ? v.slice(0, n) : '');
export const empty = (status: number): Response => new Response(null, { status, headers: CORS });
export const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { ...CORS, 'content-type': 'application/json' } });
export const onRequestOptions = async (): Promise<Response> => empty(204);
export const country = (request: Request): string => (request.headers.get('cf-ipcountry') || '').slice(0, 2);
export const tooLarge = (request: Request, max: number): boolean => Number(request.headers.get('content-length') ?? 0) > max;
