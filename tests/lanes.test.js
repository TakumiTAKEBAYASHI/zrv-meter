import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encode } from '../js/highway-data.js';
import { LANE_DEG, Lanes, lanesSoon, pickLanes } from '../js/lanes.js';
import { track } from '../js/route.js';
import { lanePath } from '../js/turns.js';

const on = (lanes, shape) => pickLanes(lanes, shape)?.map((l) => l.on || '.').join('') ?? null;

test('曲がる向きに合う車線を選ぶ', () => {
  assert.equal(on('LT,T,R', -90), 'L..');
  assert.equal(on('LT,T,R,R', 90), '..RR');
  assert.equal(on('T,Tr', 25), '.r');
  assert.equal(on('LT,T,R', 45), '..R');
  assert.equal(on('LT,T,R', 'back'), '..R');
});

test('矢印のない端の車線からは曲がれるとみなす。決められないときは出さない', () => {
  assert.equal(on('-,T,R', -90), 'L..');
  assert.equal(on('L,-', 90), '.R');
  assert.equal(on('T,T,R', -90), null);
  assert.equal(on('T,T', 25), null);
  assert.equal(on('LT,T,R', 'goal'), null);
  assert.equal(on('R', 90), null);
});

// 北へ進み、300mほど先で右折する道
const Y = 36.5, X = 139.9, north = (m) => Y + m / 111320, east = (m) => X + m / (111320 * Math.cos((Y * Math.PI) / 180));
const made = () => {
  const route = track([[X, Y], [X, north(200)], [X, north(300)], [east(200), north(300)]]);
  return { ...route, turns: [{ at: route.run[2], spot: route.points[2], shape: 90 }] };
};
const mark = (ends) => {
  const l = new Lanes(), t = [...new Set(ends.map((e) => e[3]))], r = made();
  l.fill({ t, p: encode(ends.map(([x, y]) => [north(y), east(x)])), d: ends.map((e) => e[2].toString(36)).join(''), k: ends.map((e) => t.indexOf(e[3])) });
  l.mark(r);
  return r.turns[0].lanes?.map((v) => v.all).join() ?? null;
};

test('曲がる場所の手前で終わる、同じ向きの車線だけを使う', () => {
  assert.equal(mark([[0, 285, 0, 'LT,R']]), 'LT,R');
  assert.equal(mark([[0, 285, 18, 'LT,R']]), null); // 対向車線
  assert.equal(mark([[0, 285, 9, 'LT,R']]), null); // 交差する道
  assert.equal(mark([[30, 285, 0, 'LT,R']]), null); // 隣の道
  assert.equal(mark([[0, 150, 0, 'LT,R']]), null); // 手前の別の交差点
  assert.equal(mark([[0, 250, 0, 'T,R'], [0, 295, 0, 'LT,T,R']]), 'LT,T,R'); // 近いほう
});

test('出し始める距離は、速いほど早い', () => {
  assert.deepEqual([lanesSoon(299, null), lanesSoon(400, 40), lanesSoon(600, 100)], [true, false, true]);
});

test('矢印が枠に収まる', () => {
  for (const deg of Object.values(LANE_DEG)) for (const n of lanePath(deg).match(/-?\d+(\.\d+)?/g)) assert.ok(Math.abs(n) <= 12.5, `${deg} ${n}`);
});

test('読めなくても止まらず、間を空けて読み直す', async () => {
  const l = new Lanes(), old = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => { n++; throw new Error('圏外'); };
  await l.load(0); await l.load(1000); await l.load(31000);
  globalThis.fetch = old;
  assert.equal(n, 2);
  l.mark(made());
});

test('公開するデータが読める', () => {
  const l = new Lanes();
  l.fill(JSON.parse(readFileSync(new URL('../data/lanes.json', import.meta.url))));
  assert.ok(l.ends.length > 15000, `${l.ends.length}`);
  assert.ok(l.ends.every((e) => e.lat > 24 && e.lat < 45.7 && e.lon > 122 && e.lon < 146.5 && e.deg >= 0 && e.deg < 360 && [...e.lanes].every((c) => c === ',' || c in LANE_DEG)));
});
