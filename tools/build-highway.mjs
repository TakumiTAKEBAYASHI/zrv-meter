// 全国の高速道路の線と施設（IC・JCT・SA・PA・出口）を、OpenStreetMap から作って data/highway.json に書く。
// 使い方: node tools/build-highway.mjs <Overpass の返事（*.json）を置いたフォルダー>
// 返事は、日本を20ほどの範囲に分けて、範囲ごとに次の問い合わせで取る（BOX = 南,西,北,東）:
//   [out:json][timeout:90];(way[highway=motorway](BOX);way[highway=trunk][motorroad=yes](BOX););out geom;
//   node(w)[highway=motorway_junction];out body;
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { encode, spotFrom } from '../js/highway-data.js';

const dir = process.argv[2];
const ways = new Map(), exits = new Map();
for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
  for (const e of JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).elements) {
    if (e.type === 'way' && e.geometry && !e.geometry.includes(null)) ways.set(e.id, e);
    if (e.type === 'node' && e.tags?.name) exits.set(e.id, e.tags.name);
  }
}

// 向きのある道に直す。対面通行の区間は両方向を作る
const roads = [];
for (const w of ways.values()) {
  const t = w.tags, one = t.oneway ?? (t.highway === 'motorway' ? 'yes' : 'no');
  if (t.access === 'no' || t.construction) continue;
  const both = one === 'no', name = (t['name:ja'] ?? t.name ?? '').normalize('NFKC').split(';')[0].trim();
  const make = (rev) => { const nodes = rev ? w.nodes.toReversed() : w.nodes, geo = rev ? w.geometry.toReversed() : w.geometry; roads.push({ id: w.id, name, ref: t.ref ?? '', both, nodes, geo: geo.map((g) => [g.lat, g.lon]) }); };
  if (one !== '-1') make(false);
  if (both || one === '-1') make(true);
}
const face = (a, b) => Math.atan2((b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180), b[0] - a[0]);
const starts = new Map();
for (const r of roads) { r.in = face(r.geo[0], r.geo[1]); r.out = face(r.geo.at(-2), r.geo.at(-1)); const k = r.nodes[0]; starts.set(k, [...(starts.get(k) ?? []), r]); }
// 次の道。同じ名前 → 同じ番号 → まっすぐに近い順
for (const r of roads) {
  const list = (starts.get(r.nodes.at(-1)) ?? []).filter((n) => n.id !== r.id).map((n) => {
    const turn = Math.abs(Math.atan2(Math.sin(n.in - r.out), Math.cos(n.in - r.out)));
    return { n, turn, cost: turn + (n.name && n.name === r.name ? 0 : n.ref && n.ref === r.ref ? 1 : 2) };
  }).filter((c) => c.turn < 1.2).sort((a, b) => a.cost - b.cost);
  r.next = list[0]?.n ?? null;
}
// 1つの道に複数がつながるときは、いちばん自然な1本だけを続きの線とする
const prev = new Map();
for (const r of roads) if (r.next) {
  const cost = (r.name === r.next.name ? 0 : 1) + Math.abs(Math.atan2(Math.sin(r.next.in - r.out), Math.cos(r.next.in - r.out)));
  if (!(prev.get(r.next)?.cost <= cost)) prev.set(r.next, { r, cost });
}
const seen = new Set(), chains = [];
const follow = (first) => { const c = []; for (let r = first; r && !seen.has(r); r = r.next) { if (c.length && prev.get(r)?.r !== c.at(-1)) break; seen.add(r); c.push(r); } if (c.length) chains.push(c); };
for (const r of roads) if (!prev.has(r)) follow(r);
for (const r of roads) if (!seen.has(r)) follow(r); // 環状線

// 形を間引く（ずれ4mまで）。施設と道の変わり目の点は残す
function thin(pts, keep) {
  const kx = 111320 * Math.cos((pts[0][0] * Math.PI) / 180), out = new Set(keep), stack = [];
  const fixed = [...keep].sort((a, b) => a - b);
  for (let i = 1; i < fixed.length; i++) stack.push([fixed[i - 1], fixed[i]]);
  while (stack.length) {
    const [a, b] = stack.pop(); let far = 4, at = -1;
    const [dx, dy] = [(pts[b][1] - pts[a][1]) * kx, (pts[b][0] - pts[a][0]) * 111320], len = dx * dx + dy * dy || 1;
    for (let i = a + 1; i < b; i++) {
      const x = (pts[i][1] - pts[a][1]) * kx, y = (pts[i][0] - pts[a][0]) * 111320, t = Math.max(0, Math.min(1, (x * dx + y * dy) / len));
      const d = Math.hypot(x - t * dx, y - t * dy); if (d > far) { far = d; at = i; }
    }
    if (at > 0) { out.add(at); stack.push([a, at], [at, b]); }
  }
  return [...out].sort((a, b) => a - b);
}
const names = [], nameId = (n) => { let i = names.indexOf(n); if (i < 0) i = names.push(n) - 1; return i; };
const where = new Map(); // 道 → [線, 点の番号]
const lines = chains.map((chain, id) => {
  const pts = [], keep = new Set([0]), marks = [], spots = [];
  for (const r of chain) {
    const base = Math.max(0, pts.length - 1);
    marks.push([base, r]); keep.add(base);
    r.geo.forEach((g, i) => { if (i || !pts.length) pts.push(g); });
    r.nodes.forEach((n, i) => {
      if (!exits.has(n) || (i === 0 && r !== chain[0])) return;
      const s = spotFrom(exits.get(n), r.both);
      if (s) { spots.push([base + i, s]); keep.add(base + i); }
    });
  }
  keep.add(pts.length - 1);
  const left = thin(pts, keep), at = new Map(left.map((v, i) => [v, i]));
  for (const [v, r] of marks) where.set(r, [id, at.get(v)]);
  const roadNames = []; for (const [v, r] of marks) if (roadNames.at(-1)?.[1] !== nameId(r.name)) roadNames.push([at.get(v), nameId(r.name)]);
  return { p: encode(left.map((v) => pts[v])), n: roadNames, s: spots.map(([v, s]) => [at.get(v), s.kinds, s.name]), last: chain.at(-1) };
});
for (const l of lines) { const to = l.last.next && where.get(l.last.next); if (to) l.x = to; delete l.last; }
const date = new Date().toISOString().slice(0, 10);
writeFileSync(new URL('../data/highway.json', import.meta.url), JSON.stringify({ about: '© OpenStreetMap contributors (ODbL 1.0)', date, names, lines }));
console.log(`道 ${ways.size}・線 ${lines.length}・施設 ${lines.reduce((n, l) => n + l.s.length, 0)}`);
