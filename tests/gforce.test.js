import test from 'node:test';
import assert from 'node:assert/strict';
import { carG, upFromAngles } from '../js/gforce.js';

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
