// 交差点の手前の車線ごとの矢印を、OpenStreetMap から作って data/lanes.json に書く。
// 使い方: node tools/build-lanes.mjs <Overpass の返事（*.json）を置いたフォルダー>
// 返事は、日本を9ほどの範囲に分けて、範囲ごとに次の問い合わせで取る（BOX = 南,西,北,東）:
//   [out:json][timeout:170];way[highway][~"^turn:lanes(:forward|:backward)?$"~"."](BOX);out tags geom;
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { encode } from '../js/highway-data.js';

const LETTER = { left: 'L', slight_left: 'l', sharp_left: 'K', through: 'T', right: 'R', slight_right: 'r', sharp_right: 'Q', reverse: 'U' };
const abroad = (lat, lon) => (lat > 34.72 && lon < 130.5 && lat > 33 && lon < 129.9) || (lat > 36.5 && lon < 132) || (lat > 40 && lon < 138.5) || (lat > 28.5 && lon < 128.2) || lat > 45.6;
const letters = (text) => text.split('|').map((lane) => [...new Set(lane.split(';').map((d) => LETTER[d.trim()] ?? ''))].join('') || '-').join(',');
const dir = process.argv[2], seen = new Map();
for (const f of readdirSync(dir).filter((n) => n.endsWith('.json'))) {
  for (const { id, tags: t, geometry: g } of JSON.parse(readFileSync(`${dir}/${f}`, 'utf8')).elements) {
    if (!g || g.length < 2 || abroad(g[0].lat, g[0].lon)) continue;
    const oneway = ['yes', '1', 'true'].includes(t.oneway) || t.highway === 'motorway' || t.junction === 'roundabout';
    const add = (text, line, way) => {
      const lanes = text && letters(text);
      if (!lanes || !lanes.includes(',') || !/[A-Za-z]/.test(lanes)) return; // 1車線や、矢印のない道は使わない
      const b = line.at(-1);
      // 終わりの手前10mほどからの向き
      const kx = 111320 * Math.cos((b.lat * Math.PI) / 180), off = (p) => [(b.lon - p.lon) * kx, (b.lat - p.lat) * 111320];
      const a = line.slice(0, -1).reverse().find((p) => Math.hypot(...off(p)) > 10) ?? line[0], [x, y] = off(a);
      const deg = Math.round((((Math.atan2(x, y) * 180) / Math.PI + 360) % 360) / 10) % 36;
      seen.set(`${id}${way}`, { lat: b.lat, lon: b.lon, deg, lanes });
    };
    if (oneway) add(t['turn:lanes'] ?? t['turn:lanes:forward'], g, 'f'); // 向きの分からない turn:lanes は使わない
    else { add(t['turn:lanes:forward'], g, 'f'); add(t['turn:lanes:backward'], [...g].reverse(), 'b'); }
  }
}
const all = [...seen.values()].sort((a, b) => Math.floor(a.lat * 20) - Math.floor(b.lat * 20) || a.lon - b.lon);
const count = new Map();
for (const e of all) count.set(e.lanes, (count.get(e.lanes) ?? 0) + 1);
const t = [...count].sort((a, b) => b[1] - a[1]).map(([l]) => l), at = new Map(t.map((l, i) => [l, i]));
writeFileSync(new URL('../data/lanes.json', import.meta.url), JSON.stringify({ t, p: encode(all.map((e) => [e.lat, e.lon])), d: all.map((e) => e.deg.toString(36)).join(''), k: all.map((e) => at.get(e.lanes)) }));
console.log(`車線の区間 ${all.length}、種類 ${t.length}`, t.slice(0, 12));
