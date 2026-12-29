// 全国の信号のある交差点（位置と名前）を、OpenStreetMap から作って data/signals.json に書く。
// 使い方: node tools/build-signals.mjs <Overpass の返事（*.json）を置いたフォルダー>
// 返事は、日本を13ほどの範囲に分けて、範囲ごとに次の問い合わせで取る（BOX = 南,西,北,東）:
//   [out:json][timeout:170];node[highway=traffic_signals](BOX);out qt;nwr[junction=yes][name](BOX);out center qt;
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { encode } from '../js/highway-data.js';

const SAME_NAME_M = 120, JOIN_M = 40, WIDE_M = 60; // 同じ名前をまとめる・近くへ入れる距離と、名前のない交差点の大きさの上限
const dir = process.argv[2], lights = new Map(), places = new Map();
// 範囲に入ってしまう、国外（韓国・中国・ロシア）の沿岸
const abroad = (lat, lon) => (lat > 34.72 && lon < 130.5 && lat > 33 && lon < 129.9) || (lat > 36.5 && lon < 132) || (lat > 40 && lon < 138.5) || (lat > 28.5 && lon < 128.2) || lat > 45.6;
const clean = (t) => (t['name:ja'] ?? t.name ?? '').normalize('NFKC').split(/[;\/]/)[0].replace(/\s*\([^)]*\)$/, '').trim();
for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
  for (const e of JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).elements) {
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon, t = e.tags ?? {};
    if (lat == null || abroad(lat, lon)) continue;
    if (t.highway === 'traffic_signals') lights.set(e.id, { lat, lon, name: clean(t) });
    else if (clean(t)) places.set(`${e.type}${e.id}`, { lat, lon, name: clean(t) });
  }
}
const far = (a, b) => Math.hypot((a.lat - b.lat) * 111320, (a.lon - b.lon) * 111320 * Math.cos((a.lat * Math.PI) / 180));
const CELL = 0.002; // 120m より大きい升目
class Cells {
  constructor() { this.map = new Map(); }

  key(y, x) { return y * 1e6 + x; }

  add(p, v) { const k = this.key(Math.floor(p.lat / CELL), Math.floor(p.lon / CELL)); if (!this.map.has(k)) this.map.set(k, []); this.map.get(k).push([p, v]); }

  // 距離の近い順。条件に合うものだけ
  near(p, m, ok = () => true) {
    const y = Math.floor(p.lat / CELL), x = Math.floor(p.lon / CELL), out = [];
    for (let a = y - 1; a <= y + 1; a++) for (let b = x - 1; b <= x + 1; b++) for (const [q, v] of this.map.get(this.key(a, b)) ?? []) { const d = far(p, q); if (d <= m && ok(v)) out.push([d, v]); }
    return out.sort((a, b) => a[0] - b[0]).map(([, v]) => v);
  }
}
const groups = [], cells = new Cells();
const join = (g, p) => { g.pts.push(p); cells.add(p, g); };
const fresh = (p) => { const g = { name: p.name, pts: [] }; groups.push(g); join(g, p); };
const all = [...lights.values()].sort((a, b) => a.lat - b.lat || a.lon - b.lon);
for (const p of all.filter((q) => q.name)) { const g = cells.near(p, SAME_NAME_M, (v) => v.name === p.name)[0]; if (g) join(g, p); else fresh(p); }
for (const p of all.filter((q) => !q.name)) {
  const g = cells.near(p, JOIN_M, (v) => v.name || v.pts.every((q) => far(p, q) <= WIDE_M))[0];
  if (g) join(g, p); else fresh(p);
}
for (const g of groups) { g.lat = g.pts.reduce((s, p) => s + p.lat, 0) / g.pts.length; g.lon = g.pts.reduce((s, p) => s + p.lon, 0) / g.pts.length; }
// 信号に名前がなければ、すぐそばの交差点の名前を使う
let lent = 0;
for (const p of places.values()) { const g = cells.near(p, JOIN_M)[0]; if (g && !g.name) { g.name = p.name; lent++; } }
const order = groups.sort((a, b) => !a.name - !b.name || Math.floor(a.lat * 20) - Math.floor(b.lat * 20) || a.lon - b.lon);
const named = order.filter((g) => g.name);
// p: 位置（名前のあるものが先）、n: 先頭からの名前
writeFileSync(new URL('../data/signals.json', import.meta.url), JSON.stringify({ n: named.map((g) => g.name).join('\n'), p: encode(order.map((g) => [g.lat, g.lon])) }));
console.log(`信号 ${lights.size} → 交差点 ${order.length}、名前つき ${named.length}（うち交差点の名前を借りたもの ${lent}）`);
