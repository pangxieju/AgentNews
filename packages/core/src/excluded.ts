/**
 * 误分类 / 剔除条目：不进入排名（详情页保留、noindex）。
 * 与 packages/web/src/lib/excluded-slugs.json 保持一致（前端列表也用它过滤）。
 * 改这个清单时，两处都要改。
 */
export const EXCLUDED_SLUGS: readonly string[] = ['theia', 'vercel-ai-sdk', 'open-interpreter'];

export const EXCLUDED_SLUG_SET: ReadonlySet<string> = new Set(EXCLUDED_SLUGS);
