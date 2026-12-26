import test from 'node:test';
import assert from 'node:assert/strict';
import { isNear, nextTurn, turnDistance, turnPath, turnsFrom } from '../js/turns.js';

const run = Array.from({ length: 11 }, (_, i) => i * 100);
const steps = [
  { type: 11, name: '出発の道', way_points: [0, 3] }, { type: 0, name: '桜田通り', way_points: [3, 4] }, { type: 1, name: '-', way_points: [4, 6] },
  { type: 6, name: '道なり', way_points: [6, 7] }, { type: 7, name: '', exit_number: 2, way_points: [7, 10] }, { type: 10, name: '-', way_points: [10, 10] },
];

test('次に曲がる場所・向き・道の名前を出し、通り過ぎたら次へ進む', () => {
  const turns = turnsFrom(steps, run);
  assert.deepEqual(turns.map((t) => [t.at, t.text, t.name]), [[300, '左折', '桜田通り'], [400, '右折', ''], [700, 'ロータリー 2番目の出口', ''], [1000, '目的地', '']]);
  assert.deepEqual([nextTurn(turns, 0).m, nextTurn(turns, 0).then], [300, '右折']);
  assert.equal(nextTurn(turns, 299).text, '左折');
  assert.deepEqual([nextTurn(turns, 301).text, nextTurn(turns, 301).then], ['右折', '']);
  assert.equal(nextTurn(turns, 1000), null);
});

test('案内がない、知らない番号、範囲外の位置でも止まらない', () => {
  assert.deepEqual(turnsFrom(undefined, run), []);
  assert.deepEqual(turnsFrom([{ type: 99, way_points: [1, 2] }, { type: 0, way_points: [50, 60] }, { type: 0 }], run), []);
});

test('距離の丸めと、矢印の向き', () => {
  assert.deepEqual([isNear(149, null), isNear(200, 40), isNear(270, 100)], [true, false, true]);
  assert.deepEqual([3, 87, 296, 320, 970, 990, 2340].map(turnDistance), ['10m', '90m', '300m', '300m', '950m', '1.0km', '2.3km']);
  for (const shape of [-135, -90, -45, -25, 25, 45, 90, 135, 'round', 'back', 'goal']) {
    const d = turnPath(shape);
    assert.ok(!/NaN|undefined/.test(d), d);
    for (const n of d.match(/-?\d+(\.\d+)?/g)) assert.ok(Math.abs(n) <= 13, `${shape} ${n}`);
  }
});
