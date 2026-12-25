import test from 'node:test';
import assert from 'node:assert/strict';
import { BumpFilter, HeadingLearner, carG, restBias, upFromAngles } from '../js/gforce.js';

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

// 決まった並びの乱数（毎回同じ結果にする）
const noise = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 - 0.5; };

// 斜め yaw 度に置いて走る。plan: [秒数, 前後G, 左右G]。速度は0.35秒ごと、0.25秒遅れ、1km/h刻み
function drive(learner, yaw, plan, { rot = true, seed = 7 } = {}) {
  const rnd = noise(seed), y = (yaw * Math.PI) / 180;
  let t = 0, v = 40, nextSpeed = 0;
  const past = [];
  for (const [sec, long, lat] of plan) for (let end = t + sec * 1000; t < end; t += 16) {
    v = Math.max(0, v + long * 9.81 * 3.6 * 0.016);
    past.push(v);
    const L = long + rnd() * 0.15, S = lat + rnd() * 0.15; // 路面の振動
    const g = { lat: S * Math.cos(y) + L * Math.sin(y), long: L * Math.cos(y) - S * Math.sin(y) };
    learner.motion(t, g, rot ? [rnd() * 30, lat * 60 + rnd() * 30, rnd() * 30] : null);
    if (t >= nextSpeed) { nextSpeed += 350; learner.speed(t, Math.round(past[Math.max(0, past.length - 16)])); }
  }
}
const deg = (r) => (r * 180) / Math.PI;
const CITY = [[4, 0.15, 0], [5, 0, 0.25], [4, -0.2, 0], [3, 0, 0], [4, 0.2, 0.1], [5, 0, -0.3], [4, -0.15, 0], [4, 0.18, 0], [4, -0.2, 0]];

for (const yaw of [-35, 0, 20, 45]) test(`斜め${yaw}度の置き方を、加速と減速から覚える`, () => {
  for (const rot of [true, false]) {
    const h = new HeadingLearner();
    drive(h, yaw, CITY, { rot });
    assert.ok(h.learned);
    assert.ok(Math.abs(deg(h.yaw) - yaw) < (rot ? 4 : 10), `${rot} ${deg(h.yaw)}`);
  }
  const h = new HeadingLearner((yaw * Math.PI) / 180);
  const y = h.yaw;
  const g = h.toCar({ lat: 0.3 * Math.sin(y), long: 0.3 * Math.cos(y) });
  assert.ok(Math.abs(g.long - 0.3) < 1e-9 && Math.abs(g.lat) < 1e-9);
});

test('一定速度やカーブだけでは向きを変えない', () => {
  const h = new HeadingLearner(0.2);
  drive(h, 30, [[10, 0, 0], [10, 0, 0.3], [10, 0, -0.3]]);
  assert.equal(h.learned, false);
  assert.equal(h.yaw, 0.2);
});

test('置き直したら覚え直す', () => {
  const h = new HeadingLearner();
  drive(h, 25, CITY);
  h.reset();
  drive(h, -20, CITY);
  assert.ok(Math.abs(deg(h.yaw) + 20) < 4, String(deg(h.yaw)));
});

test('段差のガタつきで点が飛ばず、本当の加速には遅れすぎない', () => {
  const f = new BumpFilter(), rnd = noise(3);
  let peak = 0, oldPeak = 0, old = 0, reached = null;
  for (let t = 0; t < 6000; t += 16) {
    const bump = (t > 1000 && t < 1250) || (t > 2000 && t < 2080);
    const jolt = bump ? Math.sin(t / 12) * 0.9 + 0.35 : rnd() * 0.04;
    const long = (t > 4000 ? 0.4 : 0) + jolt;
    const v = f.push(t, { lat: jolt * 0.5, long, vert: bump ? Math.cos(t / 12) : rnd() * 0.04 });
    old += (long - old) * (1 - Math.exp(-16 / 180));
    if (t < 4000) { peak = Math.max(peak, Math.abs(v.long)); oldPeak = Math.max(oldPeak, Math.abs(old)); }
    else if (reached == null && v.long > 0.4 * 0.63) reached = t - 4000;
  }
  console.log(`段差での振れ: 前 ${oldPeak.toFixed(2)}G → 今 ${peak.toFixed(2)}G、加速への反応 ${reached}ms`);
  assert.ok(peak < 0.12 && peak < oldPeak / 2, String(peak));
  assert.ok(reached < 400, String(reached));
});
