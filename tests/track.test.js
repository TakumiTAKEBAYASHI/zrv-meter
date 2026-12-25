import test from 'node:test';
import assert from 'node:assert/strict';
import { fuse } from '../js/track.js';
import { turnRates } from '../js/gforce.js';

// 本当の道が分かっている模擬走行。車速は1km/h単位、回転センサーには雑音とずれ、GPSにはトンネルと反射を入れる
function drive({ gyro = true, axis = 0, sign = 1, seed = 1 } = {}) {
  let s = seed;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const lat0 = 35.68, east = 111320 * Math.cos((lat0 * Math.PI) / 180);
  const truth = [], places = [], speeds = [], turns = [];
  let e = 0, n = 0, h = 0.6, drift = [0, 0];
  for (let t = 0; t <= 420000; t += 50) {
    const k = t / 1000;
    const v = k < 15 || (k > 300 && k < 320) ? 0 : 13 + 5 * Math.sin(k / 17); // 停車、約30〜65km/h
    const w = v ? 0.16 * Math.sin(k / 9) * (Math.sin(k / 31) > 0 ? 1 : 0.15) : 0; // 右回りが正（rad/秒）
    h += w * 0.05; e += v * Math.sin(h) * 0.05; n += v * Math.cos(h) * 0.05;
    if (t % 250 === 0) speeds.push([t, 0x0d, Math.floor(v * 3.6 * 1.01)]);
    if (t % 200 === 0) { const y = (-w * 180) / Math.PI * sign + 0.4 + gauss() * 0.4; turns.push(axis ? [t, 'y', gauss(), y] : [t, 'y', y, gauss()]); }
    if (t % 1000 === 0) {
      truth.push([t, e, n]);
      const tunnel = k > 100 && k < 160, city = k > 220 && k < 280;
      drift = drift.map((d) => d * 0.8 + gauss() * (city ? 18 : 1.5));
      if (!tunnel) places.push([t, 'p', lat0 + (n + drift[1]) / 111320, 139.76 + (e + drift[0]) / east, city ? 25 : 6]);
    }
  }
  const error = (list, from, to) => {
    const d = truth.filter(([t]) => t >= from * 1000 && t <= to * 1000).map(([t, x, y]) => {
      const i = list.findLastIndex((p) => p[0] <= t), a = list[i], b = list[i + 1] ?? a;
      const q = b[0] > a[0] ? (t - a[0]) / (b[0] - a[0]) : 0;
      return Math.hypot((a[3] + (b[3] - a[3]) * q - 139.76) * east - x, (a[2] + (b[2] - a[2]) * q - lat0) * 111320 - y);
    });
    return { mean: d.reduce((p, q) => p + q, 0) / d.length, max: Math.max(...d) };
  };
  const got = fuse(places, speeds, gyro ? turns : []);
  const show = (l) => Object.fromEntries([['tunnel', 101, 159], ['city', 221, 279], ['open', 20, 95]].map(([k, a, b]) => { const r = error(l, a, b); return [k, [Math.round(r.mean), Math.round(r.max)]]; }));
  return { got, raw: show(places), fused: got && show(got.places), first: got && error(got.places, 0, 14) };
}

test('トンネルとビル街の位置が、車速と回転センサーで改善する', () => {
  for (const seed of [1, 22, 333]) {
    const { got, raw, fused, first } = drive({ seed });
    console.log(`seed ${seed} 平均/最大(m) GPSのみ`, JSON.stringify(raw), '補正', JSON.stringify(fused));
    assert.equal(got.gyro, true);
    assert.ok(fused.tunnel[1] < 20, 'トンネル');
    assert.ok(fused.city[0] < raw.city[0] * 0.6, 'ビル街');
    assert.ok(fused.open[0] <= raw.open[0] + 1, '見通しのよい道で悪くしない');
    assert.ok(first.max < 12, '発進前');
  }
});

test('回転センサーの軸の並びや符号が違っても、自動で合わせる', () => {
  for (const o of [{ axis: 1 }, { sign: -1 }, { axis: 1, sign: -1 }]) {
    const { got, fused } = drive(o);
    assert.equal(got.gyro, true);
    assert.ok(fused.tunnel[1] < 20, JSON.stringify([o, fused]));
  }
});

test('回転センサーがなくても、車速だけで補正する', () => {
  const { got, raw, fused } = drive({ gyro: false });
  console.log('車速だけ 平均/最大(m)', JSON.stringify(raw), JSON.stringify(fused));
  assert.equal(got.gyro, false);
  assert.ok(fused.city[0] < raw.city[0]);
  assert.ok(fused.tunnel[0] <= raw.tunnel[0] + 2, '測位のない間を悪くしない');
  assert.ok(fused.open[0] <= raw.open[0] + 1);
});

test('材料が足りなければ補正しない。記録が途切れた区間は推定で埋めない', () => {
  assert.equal(fuse([[0, 'p', 35, 139, 5]], [], []), null);
  const places = [], speeds = [];
  for (let t = 0; t <= 120000; t += 1000) if (t < 40000 || t > 80000) { places.push([t, 'p', 35 + t / 1e7, 139, 5]); speeds.push([t, 13, 40]); }
  const got = fuse(places, speeds, []).places;
  assert.ok(got.every((p) => p[0] < 52000 || p[0] > 76000));
});

test('上から見た回転の速さ（2通りの軸の並び）', () => {
  // 画面を上に向けて置き、z軸まわりに回す
  assert.deepEqual(turnRates([10, 0, 0], [0, 0, 1]), [10, 0]);
  assert.deepEqual(turnRates([0, 0, 10], [0, 0, 1]), [0, 10]);
});

test('でたらめな回転の値は使わない。測位が何度か飛んでも、正しい値は使う', () => {
  const run = (rate, jump) => {
    const places = [], speeds = [], turns = [];
    let h = 0, e = 0, n = 0;
    for (let t = 0; t <= 600000; t += 200) {
      const w = 0.12 * Math.sin(t / 9000);
      h += w * 0.2; e += 12 * Math.sin(h) * 0.2; n += 12 * Math.cos(h) * 0.2;
      turns.push([t, 'y', rate(w, t), 0]);
      if (t % 1000) continue;
      speeds.push([t, 13, 43]);
      const far = jump && t % 60000 === 30000 ? 300 : 0;
      places.push([t, 'p', 35 + (n + far) / 111320, 139 + e / (111320 * Math.cos((35 * Math.PI) / 180)), 5]);
    }
    return fuse(places, speeds, turns).gyro;
  };
  const right = (w) => (-w * 180) / Math.PI;
  assert.equal(run(right, true), true);
  assert.equal(run((w, t) => 8 * Math.sin(t / 3700), false), false);
  assert.equal(run((w) => right(w) * 3, false), false);
});
