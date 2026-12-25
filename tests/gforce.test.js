import test from 'node:test';
import assert from 'node:assert/strict';
import { carG, restBias, upFromAngles } from '../js/gforce.js';

// 車の座標（右, 前, 上）での端末の軸。tilt: 画面を上に向ける角度
function phone(angle, tilt) {
  const c = Math.cos(tilt), s = Math.sin(tilt);
  const top = [0, s, c], z = [0, -c, s], right = [1, 0, 0];
  const neg = (v) => v.map((n) => -n);
  if (angle === 0) return [right, top, z];
  return angle === 90 ? [top, neg(right), z] : [neg(top), right, z];
}
const dot = (a, b) => a.reduce((n, v, i) => n + v * b[i], 0);

for (const angle of [0, 90, -90]) for (const tilt of [0, 0.4]) for (const sign of [1, -1]) {
  test(`前0.3G・右0.2G: 回転${angle} 傾き${tilt} ${sign < 0 ? 'iOS' : '規格'}の符号`, () => {
    const axes = phone(angle, tilt);
    const car = [0.2 * 9.81, 0.3 * 9.81, 0];
    const acc = axes.map((a) => sign * dot(a, car));
    const up = axes.map((a) => a[2]);
    const all = acc.map((v, i) => v + sign * 9.81 * up[i]);
    for (const ref of [up, null]) {
      const g = carG(acc, all, ref, angle, sign < 0);
      assert.ok(Math.abs(g.lat - 0.2) < 1e-6 && Math.abs(g.long - 0.3) < 1e-6, JSON.stringify(g));
    }
  });
}

test('角度から上向きを求める', () => {
  const near = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  assert.ok(near(upFromAngles(0, 0), [0, 0, 1])); // 机に平置き
  assert.ok(near(upFromAngles(90, 0), [0, 1, 0])); // 縦に立てる
  assert.ok(near(upFromAngles(0, -90), [1, 0, 0])); // 横に立てる
});

test('静止中のずれを求める。揺れているとき、加速中、データ不足では null', () => {
  const make = (n, f) => Array.from({ length: n }, (_, i) => f(i));
  const b = restBias(make(60, (i) => [0.3 + (i % 2 ? 0.05 : -0.05), -0.2, 0.1]));
  assert.ok([0.3, -0.2, 0.1].every((v, i) => Math.abs(b[i] - v) < 1e-9));
  assert.equal(restBias(make(60, (i) => [i % 2 ? 1.5 : -1.5, 0, 0])), null);
  assert.equal(restBias(make(60, () => [0, 2, 0])), null);
  assert.equal(restBias(make(5, () => [0, 0, 0])), null);
});

test('ずれを差し引いても、重力の向きは変わらず、前0.3Gが正しく出る', () => {
  const bias = [0.2, 0.3, -0.4];
  const acc = [0, 0, 0.3 * 9.81 * -1].map((v, i) => v + bias[i]);
  const all = acc.map((v, i) => v + [0, 9.81, 0][i]);
  const zero = (a) => a.map((v, i) => v - bias[i]);
  const g = carG(zero(acc), zero(all), [0, 1, 0], 0, false);
  assert.ok(Math.abs(g.long - 0.3) < 1e-9 && Math.abs(g.lat) < 1e-9);
});
