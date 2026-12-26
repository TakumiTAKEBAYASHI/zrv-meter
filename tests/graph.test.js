import test from 'node:test';
import assert from 'node:assert/strict';
import { GRAPHS, collect, hasData, scale, thin, timeTicks } from '../js/graph.js';
import { Playback } from '../js/playback.js';
import { METRICS } from '../js/metrics.js';

const series = (id) => GRAPHS.flatMap((g) => g.series).find((s) => s.id === id);

test('グラフの項目は、すべて使える項目', () => {
  for (const s of GRAPHS.flatMap((g) => g.series)) assert.ok(s.g || METRICS[s.id], s.id);
});

test('値はメーターと同じ単位になり、途切れた区間はつながない', () => {
  const rows = [[0, 0x9a, { volts: 250, amps: 100 }], [1000, 0x9a, { volts: 250, amps: -40 }], [60000, 0x9a, { volts: 250, amps: 0 }]];
  const play = new Playback({ start: 0, supported: [0x9a], rows });
  const got = collect(play, series('hybridPower'));
  assert.deepEqual(got.map((p) => p[0]), [0, 1000, 1001, 60000]);
  assert.ok(Math.abs(got[0][1] - 25 * 1.35962) < 1e-9); // PS
  assert.ok(got[1][1] < 0);
  assert.equal(got[2][1], null);
  assert.equal(hasData(play, series('speed')), false);
});

test('間引いても、一瞬の山と谷が残る', () => {
  const points = Array.from({ length: 20000 }, (_, i) => [i * 100, i === 7777 ? 180 : i === 12345 ? -50 : 40]);
  const out = thin(points, 0, 2000000, 300);
  assert.ok(out.length <= 604, String(out.length));
  assert.equal(Math.max(...out.map((p) => p[1])), 180);
  assert.equal(Math.min(...out.map((p) => p[1])), -50);
  assert.ok(out.every((p, i) => !i || p[0] >= out[i - 1][0]));
});

test('拡大した範囲の端まで線が届き、途切れも残る', () => {
  const points = [[0, 1], [1000, 2], [1001, null], [9000, 3], [10000, 4], [11000, 5]];
  assert.deepEqual(thin(points, 9500, 10500, 100), [[9000, 3], [10000, 4], [11000, 5]]);
  assert.ok(thin(points, 500, 9500, 100).some((p) => p[1] === null));
});

test('縦軸: 0を含む、きりのよい目盛り、わずかな変化を大げさにしない', () => {
  assert.deepEqual(scale([0, 98], { zero: true, span: 40 }).ticks, [0, 50, 100]);
  const p = scale([-62, 110], { zero: true, span: 40 });
  assert.ok(p.lo <= -62 && p.hi >= 110 && p.ticks.includes(0));
  const soc = scale([55, 55.4], { span: 20 });
  assert.ok(soc.hi - soc.lo >= 20);
  assert.deepEqual([scale([60], { range: [0, 100] }).lo, scale([60], { range: [0, 100] }).hi], [0, 100]);
  assert.ok(scale([], { zero: true, span: 40 }).ticks.length >= 2);
});

test('時間の目盛りは、きりのよい間隔', () => {
  assert.deepEqual(timeTicks(0, 160000, 4), [0, 60000, 120000]);
  assert.ok(timeTicks(0, 3 * 3600000, 4).length <= 5);
});
