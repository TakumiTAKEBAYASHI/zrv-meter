import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decode, encode, spotFrom } from '../js/highway-data.js';
import { Highway, Roads } from '../js/highway.js';
import { describe, pick } from '../js/highway-panel.js';
import { track } from '../js/route.js';

const roads = new Roads(JSON.parse(readFileSync(new URL('../data/highway.json', import.meta.url))));
const names = (list) => list.map((p) => p.kinds + p.name);
const lineOf = (...stops) => roads.lines.findIndex((l) => { let i = -1; return stops.every((n) => (i = l.spots.findIndex((p, k) => k > i && p.kinds + p.name === n)) >= 0); });
const down = lineOf('I東京', 'I厚木', 'I静岡'), up = lineOf('I静岡', 'I厚木', 'I東京');
const spot = (id, n) => roads.lines[id].spots.find((p) => p.kinds + p.name === n);
const face = (a, b) => Math.atan2((b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180), b[0] - a[0]);
const cut = (id, from, to) => roads.lines[id].pts.slice(from, to + 1);
const routeOf = (pts) => track(pts.map(([a, b]) => [b, a]));

test('名前から、種類と短い名前を取り出す', () => {
  const s = (t, both) => { const r = spotFrom(t, both); return `${r.kinds} ${r.name}`; };
  assert.equal(s('海老名ＳＡ（下り）'), 'S 海老名');
  assert.equal(s('足柄SA/スマートIC（上り）'), 'SM 足柄');
  assert.equal(s('横浜青葉IC/JCT'), 'JI 横浜青葉');
  assert.equal(s('大井川焼津藤枝スマート'), 'M 大井川焼津藤枝');
  assert.equal(s('鏡石PA;鏡石スマートIC'), 'PM 鏡石');
  assert.equal(s('三ケ日ＪＣＴ'), 'J 三ケ日');
  assert.equal(s('渋谷出口'), 'E 渋谷');
  assert.equal(s('加茂岩倉PA(上り)', true), 'P 加茂岩倉(上り)');
});

test('線の文字列は、約1mの誤差で元に戻る', () => {
  const p = [[35.12345, 139.5], [35.1, 139.61234], [-1.5, 0]];
  assert.deepEqual(decode(encode(p)), p);
});

test('走っている向きの東名高速だけを見分け、この先の施設を順に並べる', () => {
  assert.ok(down >= 0 && up >= 0 && down !== up);
  for (const [id, want] of [[down, ['I大井松田', 'P鮎沢', 'SM足柄', 'I御殿場']], [up, ['P中井', 'I秦野中井', 'J伊勢原', 'I厚木']]]) {
    const line = roads.lines[id], i = spot(id, id === down ? 'P中井' : 'I大井松田').i;
    const [a, b] = [line.pts[i], line.pts[i + 1]], hit = roads.match((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, face(a, b));
    assert.equal(hit.id, id);
    assert.equal(roads.name(id, hit.i), '東名高速道路');
    assert.deepEqual(names(roads.ahead(id, hit.s)).slice(0, 4), want);
  }
});

test('速い走行が続いたときだけ出し、離れてしばらくで消す', () => {
  const h = new Highway(), line = roads.lines[down], i = spot(down, 'P中井').i + 1, [a, b] = [line.pts[i], line.pts[i + 1]];
  h.roads = roads;
  const at = { lat: a[0], lon: a[1], heading: (face(a, b) * 180) / Math.PI }, away = { ...at, lat: at.lat + 0.02 };
  assert.equal(h.update(at, 40, null, null, 0), null);
  assert.equal(h.update(at, 40, null, null, 9000), null); // 下の道の速さ
  assert.equal(h.update(at, 90, null, null, 10000), null);
  const on = h.update(at, 90, null, null, 15000);
  assert.equal(on.name, '東名高速道路');
  assert.ok(Math.abs(on.list[0].s - on.list[0].m / 25) < 1);
  assert.ok(h.update(at, 10, null, null, 20000)); // 渋滞しても消えない
  assert.ok(h.update(away, 50, null, null, 25000));
  assert.equal(h.update(away, 50, null, null, 36000), null);
});

test('ルートがあれば、降りるICまでを出す。反対車線の施設は混ざらない', () => {
  const from = spot(down, 'I東京').i - 10, off = spot(down, 'I大井松田').i, pts = cut(down, from, off), [lat, lon] = pts.at(-1);
  const list = roads.along(routeOf([...pts, ...Array.from({ length: 40 }, (_, k) => [lat + 0.001 * (k + 1), lon + 0.0002])]));
  assert.deepEqual(names(list), names(roads.ahead(down, roads.lines[down].run[from] - 1)).slice(0, list.length));
  assert.equal(names(list).at(-1), 'I大井松田');
  assert.deepEqual(list.filter((p) => p.out).map((p) => p.name), ['大井松田']);
});

test('ルートがJCTで別の高速へ移るときは、その先の施設も続ける', () => {
  const j = spot(down, 'J御殿場'), shin = roads.lines.findIndex((l) => l.names.some(([, n]) => roads.names[n] === '新東名高速道路') && l.spots.some((p) => p.name === '駿河湾沼津') && l.spots.findIndex((p) => p.name === '駿河湾沼津') < l.spots.findIndex((p) => p.name === '静岡'));
  assert.ok(j && shin >= 0);
  const line = roads.lines[shin], at = roads.lines[down].pts[j.i];
  let near = 0; line.pts.forEach((p, i) => { const d = (q) => Math.hypot(q[0] - at[0], q[1] - at[1]); if (d(p) < d(line.pts[near])) near = i; });
  const list = names(roads.along(routeOf([...cut(down, j.i - 60, j.i), ...cut(shin, near + 2, line.pts.length - 1)])));
  assert.ok(list.indexOf('J御殿場') >= 0 && list.findIndex((n) => n.includes('駿河湾沼津')) > list.indexOf('J御殿場'), list.join());
  assert.ok(!list.includes('I裾野'));
});

test('一覧は4件まで。SA・PAが遠くても、次の1つは必ず入れる', () => {
  const p = (kinds, name, m) => ({ kinds, name, m, s: m / 25 });
  const list = [p('I', 'a', 1), p('I', 'b', 2), p('J', 'c', 3), p('I', 'd', 4), p('PM', 'e', 50000)];
  assert.deepEqual(pick(list).map((x) => x.name), ['a', 'b', 'c', 'e']);
  assert.deepEqual(pick([list[4], ...list]).map((x) => x.name), ['e', 'a', 'b', 'c']);
  assert.deepEqual(describe(list[4]), { label: 'PA', tone: 'rest', name: 'e', note: 'スマートIC', out: false, far: '50km', time: '33分' });
});
