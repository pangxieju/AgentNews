#!/usr/bin/env node
/**
 * 生成私有统计页用的世界地图（内联 SVG path）。
 *
 * 数据源：
 *   - world-atlas countries-110m (Natural Earth, public domain)
 *   - lukes ISO country codes (alpha-2 映射)
 * 产物：packages/web/functions/stats/world.ts
 *
 * 用法：node ops/build-world-map.mjs
 */
import { writeFileSync } from 'node:fs';

const TOPO_URL = 'https://cdn.jsdelivr.net/npm/world-atlas@2.0.2/countries-110m.json';
const ISO_URL = 'https://raw.githubusercontent.com/lukes/ISO-3166-Countries-with-Regional-Codes/master/all/all.json';
const OUT = 'packages/web/functions/stats/_world.ts';

const W = 720;
const H = 360;
const SCALE = 10; // viewBox 0 0 7200 3600，坐标取整到 0.1px
const EPS = 2.4; // RDP 简化阈值（0.1px 单位）
const MIN_AREA = 30; // 丢弃小于 0.3px² 的碎岛

const topos = await (await fetch(TOPO_URL)).json();
const isoList = await (await fetch(ISO_URL)).json();

const isoByName = new Map(isoList.map((r) => [r.name.toLowerCase(), r['alpha-2']]));
const isoByNum = new Map(
  isoList.filter((r) => r['country-code'] !== '---').map((r) => [r['country-code'].padStart(3, '0'), r['alpha-2']]),
);

const sx = topos.transform.scale[0];
const sy = topos.transform.scale[1];
const tx = topos.transform.translate[0];
const ty = topos.transform.translate[1];
const rawArcs = topos.arcs;
const arcCache = new Array(rawArcs.length);

const arc = (index) => {
  if (arcCache[index]) return arcCache[index];
  let x = 0;
  let y = 0;
  const pts = rawArcs[index].map(([dx, dy]) => {
    x += dx;
    y += dy;
    return [x * sx + tx, y * sy + ty];
  });
  arcCache[index] = pts;
  return pts;
};

const project = ([lon, lat]) => [
  Math.round(((lon + 180) / 360) * W * SCALE),
  Math.round(((90 - lat) / 180) * H * SCALE),
];

const ringPoints = (ring) => {
  const out = [];
  ring.forEach((arcIndex, i) => {
    let pts = arc(arcIndex < 0 ? ~arcIndex : arcIndex);
    if (arcIndex < 0) pts = pts.slice().reverse();
    for (let j = i === 0 ? 0 : 1; j < pts.length; j++) out.push(pts[j]);
  });
  return out;
};

/** 把跨 180° 经线的环拆成若干不跨线的环（俄罗斯、斐济会横穿整张图）。 */
const unwrapLon = (ring) => {
  const out = [];
  let prev = ring[0]?.[0] ?? 0;
  for (const [lon, lat] of ring) {
    let l = lon;
    while (l - prev > 180) l -= 360;
    while (l - prev < -180) l += 360;
    out.push([l, lat]);
    prev = l;
  }
  return out;
};

const clipEdge = (poly, inside, intersect) => {
  const out = [];
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const prev = poly[(i + poly.length - 1) % poly.length];
    const ci = inside(cur);
    const pi = inside(prev);
    if (ci) {
      if (!pi) out.push(intersect(prev, cur));
      out.push(cur);
    } else if (pi) {
      out.push(intersect(prev, cur));
    }
  }
  return out;
};

const clipLon = (poly, w0, w1) => {
  let out = clipEdge(poly, (p) => p[0] >= w0, (a, b) => [w0, a[1] + ((w0 - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]);
  out = clipEdge(out, (p) => p[0] <= w1, (a, b) => [w1, a[1] + ((w1 - a[0]) / (b[0] - a[0])) * (b[1] - a[1])]);
  return out;
};

const splitAntimeridian = (ring) => {
  const un = unwrapLon(ring);
  let min = Infinity;
  let max = -Infinity;
  for (const [lon] of un) {
    if (lon < min) min = lon;
    if (lon > max) max = lon;
  }
  const k0 = Math.floor((min + 180) / 360);
  const k1 = Math.floor((max + 180) / 360);
  if (k0 === k1) return [un];
  const parts = [];
  for (let k = k0; k <= k1; k++) {
    const w0 = -180 + 360 * k;
    const clipped = clipLon(un, w0, w0 + 360);
    if (clipped.length >= 3) parts.push(clipped.map(([lon, lat]) => [lon - 360 * k, lat]));
  }
  return parts.length ? parts : [un];
};

const area = (pts) => {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return Math.abs(a) / 2;
};

const rdp = (pts, eps) => {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [first, last] = stack.pop();
    const [x1, y1] = pts[first];
    const [x2, y2] = pts[last];
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1e-9;
    let max = 0;
    let idx = -1;
    for (let i = first + 1; i < last; i++) {
      const [px, py] = pts[i];
      let t = ((px - x1) * dx + (py - y1) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const ddx = px - (x1 + t * dx);
      const ddy = py - (y1 + t * dy);
      const d = ddx * ddx + ddy * ddy;
      if (d > max) {
        max = d;
        idx = i;
      }
    }
    if (idx > 0 && max > eps * eps) {
      keep[idx] = 1;
      stack.push([first, idx], [idx, last]);
    }
  }
  return pts.filter((_, i) => keep[i]);
};

const encode = (ring) => {
  const pts = ring.map(([x, y], i) => `${i ? ' ' : ''}${x} ${y}`).join('');
  return `M${pts}Z`;
};

const polysOf = (g) => {
  const list = g.type === 'Polygon' ? [g.arcs] : g.type === 'MultiPolygon' ? g.arcs : [];
  const out = [];
  for (const poly of list) {
    const rawRings = poly.map(ringPoints).filter((r) => r.length >= 4);
    if (!rawRings.length) continue;
    const projectParts = (ring) =>
      splitAntimeridian(ring)
        .map((part) => part.map(project))
        .filter((part) => area(part) >= 1);
    const outerParts = projectParts(rawRings[0]);
    if (!outerParts.length) continue;
    const outerArea = Math.max(...outerParts.map(area));
    if (outerArea < MIN_AREA) continue;
    const parts = [...outerParts, ...rawRings.slice(1).flatMap(projectParts)];
    const d = parts
      .map((r) => {
        if (area(r) < MIN_AREA * 0.5) return '';
        const simplified = rdp(r, EPS);
        return simplified.length >= 4 ? encode(simplified) : '';
      })
      .filter(Boolean)
      .join('');
    if (d) {
      const ring = outerParts.reduce((a, b) => (area(b) > area(a) ? b : a), outerParts[0]);
      out.push({ d, area: outerArea, ring });
    }
  }
  return out;
};

const centroid = (ring) => {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
    cx += (ring[j][0] + ring[i][0]) * f;
    cy += (ring[j][1] + ring[i][1]) * f;
    a += f;
  }
  if (Math.abs(a) < 1e-6) return ring[0];
  return [Math.round(cx / (3 * a)), Math.round(cy / (3 * a))];
};

const rows = [];
for (const g of topos.objects.countries.geometries) {
  if (g.id === '010') continue; // Antarctica
  const num = String(g.id).padStart(3, '0');
  const iso = isoByNum.get(num) ?? isoByName.get(String(g.properties?.name ?? '').toLowerCase()) ?? '';
  if (!iso) {
    console.log('unmapped', g.id, g.properties?.name);
    continue;
  }
  const polys = polysOf(g);
  if (!polys.length) continue;
  const d = polys.map((p) => p.d).join('');
  const biggest = polys.reduce((a, b) => (b.area > a.area ? b : a));
  const [cx, cy] = centroid(biggest.ring);
  rows.push({ id: iso, d, cx, cy, area: Math.round(biggest.area / 100) });
}
rows.sort((a, b) => a.id.localeCompare(b.id));

const bytes = rows.reduce((s, r) => s + r.d.length, 0);
console.log(`countries=${rows.length} pathChars=${bytes}`);

const body = `// 由 ops/build-world-map.mjs 生成，勿手改。
// viewBox 0 0 ${W * SCALE} ${H * SCALE}；坐标单位为 0.1px。
export const MAP_W = ${W * SCALE};
export const MAP_H = ${H * SCALE};
export type MapCountry = { id: string; d: string; cx: number; cy: number; area: number };
export const WORLD: MapCountry[] = ${JSON.stringify(rows)};
`;
writeFileSync(OUT, body);
console.log(`wrote ${OUT} (${(body.length / 1024).toFixed(1)} KB)`);
