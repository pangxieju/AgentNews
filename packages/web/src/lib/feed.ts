export const escXml = (v: unknown): string => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
export const toStamp = (v: string | null | undefined, noon = false): string | null => {
  if (!v) return null;
  const d = new Date(noon ? `${v}T08:00:00Z` : v);
  return Number.isNaN(d.getTime()) ? null : d.toUTCString();
};
export const feedResponse = (xml: string, maxAge: number): Response =>
  new Response(xml, { headers: { 'content-type': 'application/rss+xml; charset=utf-8', 'cache-control': `public, max-age=${maxAge}` } });
export const rssXml = (o: { title: string; link: string; desc: string; self: string; buildStamp: string; entries: string }): string =>
  `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escXml(o.title)}</title>
    <link>${escXml(o.link)}</link>
    <description>${escXml(o.desc)}</description>
    <language>en</language>
    <atom:link href="${escXml(o.self)}" rel="self" type="application/rss+xml" />
    <lastBuildDate>${o.buildStamp}</lastBuildDate>
${o.entries}
  </channel>
</rss>`;
