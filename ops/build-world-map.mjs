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
    for (let j = i === 0 ? 0 : 1; j < pts.length; j++) out.push(project(pts[j]));
  });
  return out;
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
    const rings = poly.map(ringPoints).filter((r) => r.length >= 4);
    if (!rings.length) continue;
    const outerArea = area(rings[0]);
    if (outerArea < MIN_AREA) continue;
    const d = rings
      .map((r) => {
        if (area(r) < MIN_AREA * 0.5) return '';
        const simplified = rdp(r, EPS);
        return simplified.length >= 4 ? encode(simplified) : '';
      })
      .filter(Boolean)
      .join('');
    if (d) out.push({ d, area: outerArea, ring: rings[0] });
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
