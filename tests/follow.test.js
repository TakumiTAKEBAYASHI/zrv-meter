import test from 'node:test';
import assert from 'node:assert/strict';
import { Follower, zoomFor } from '../js/follow.js';
import { GSensor } from '../js/gforce.js';
import { mapStyle } from '../js/map-style.js';

const LAT = 35.68, LON = 139.76, EAST = 111320 * Math.cos((LAT * Math.PI) / 180);
// 本当の道が分かっている模擬走行。60ms ごとに進め、測位は1秒ごと。tunnel の間は測位なし
function drive({ gyro = true, axis = 0, sign = 1, seconds = 240, tunnel = [180, 215], bad = 0 } = {}) {
  let s = 7;
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const gauss = () => Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
  const f = new Follower(), out = [];
  let e = 0, n = 0, h = 0.6, fixAt = -1e9, turnAt = -1e9;
  for (let t = 0; t < seconds * 1000; t += 60) {
    const k = t / 1000, v = k < 10 ? 0 : 13 + 4 * Math.sin(k / 17), w = v ? 0.14 * Math.sin(k / 7) : 0;
    h += w * 0.06; e += v * Math.sin(h) * 0.06; n += v * Math.cos(h) * 0.06;
    if (t - fixAt >= 1000) {
      fixAt = t;
      if (k < tunnel[0] || k >= tunnel[1]) f.fix({ latitude: LAT + (n + gauss() * 2) / 111320, longitude: LON + (e + gauss() * 2) / EAST, accuracy: 6 }, t);
      if (bad && k > bad) f.fix({ latitude: LAT + 0.01, longitude: LON, accuracy: 200 }, t);
    }
    if (gyro && t - turnAt >= 200) { turnAt = t; const y = ((-w * 180) / Math.PI) * sign + 0.4; f.turn(axis ? [gauss(), y] : [y, gauss()], t); }
    const p = f.step(Math.floor(v * 3.6), t);
    if (p) out.push({ k, off: Math.hypot((p.lon - LON) * EAST - e, (p.lat - LAT) * 111320 - n), turn: Math.abs(((p.heading ?? 0) - (h * 180) / Math.PI) % 360), ...p });
  }
  const max = (from, to, key = 'off') => Math.max(...out.filter((p) => p.k >= from && p.k < to).map((p) => (key === 'turn' ? Math.min(p.turn, 360 - p.turn) : p[key])));
  return { f, out, max };
}

test('測位できている間は、本当の位置と向きから大きくずれない', () => {
  for (const o of [{}, { gyro: false }, { axis: 1, sign: -1 }]) {
    const { max } = drive(o);
    assert.ok(max(40, 180) < 15, `位置 ${max(40, 180)}`);
    assert.ok(max(60, 180, 'turn') < 30, `向き ${max(60, 180, 'turn')}`);
  }
});

test('トンネルでは、車速と回転センサーで進み続け、出たら元に戻る', () => {
  for (const o of [{}, { axis: 1, sign: -1 }]) {
    const { max, out } = drive(o), plain = drive({ gyro: false });
    assert.ok(max(180, 215) < 60, `トンネル ${max(180, 215)}`);
    assert.ok(plain.max(180, 215) > max(180, 215) * 1.5, 'センサーなしより良い');
    assert.ok(max(220, 240) < 15, `出た後 ${max(220, 240)}`);
    assert.ok(out.find((p) => p.k > 200).lost);
    assert.ok(!out.at(-1).lost);
  }
});

test('長く測位できないときは、進めるのをやめる', () => {
  const { out } = drive({ seconds: 400, tunnel: [180, 1e9] });
  const a = out.find((p) => p.k > 310), b = out.at(-1);
  assert.ok(Math.hypot(a.lat - b.lat, a.lon - b.lon) < 1e-6);
});

test('誤差の大きい測位では動かない', () => {
  assert.ok(drive({ bad: 100 }).max(100, 180) < 15);
});

test('停車中は、測位がふらついても動かない', () => {
  const f = new Follower();
  f.step(0, 0);
  f.fix({ latitude: LAT, longitude: LON, accuracy: 8 }, 0);
  for (let i = 1; i < 30; i++) {
    f.fix({ latitude: LAT + (i % 3) * 5e-5, longitude: LON - (i % 2) * 5e-5, accuracy: 8 }, i * 1000);
    const p = f.step(0, i * 1000 + 10);
    assert.ok(Math.abs(p.lat - LAT) < 1e-9 && Math.abs(p.lon - LON) < 1e-9);
    assert.equal(p.heading, null);
  }
});

test('測位前は位置なし。車速が分からなければ、測位の速度で進む', () => {
  const f = new Follower();
  assert.equal(f.step(30, 0), null);
  f.fix({ latitude: LAT, longitude: LON, accuracy: 5, speed: 10, heading: 90 }, 100);
  const from = f.step(null, 100), p = f.step(null, 600);
  assert.ok(Math.abs((p.lon - from.lon) * EAST - 5) < 0.01);
  assert.equal(Math.round(p.heading), 90);
});

test('速いほど広い範囲を表示する', () => {
  const z = [null, 0, 20, 45, 80, 100, 140].map(zoomFor);
  assert.equal(z[0], z[1]);
  for (let i = 2; i < z.length; i++) assert.ok(z[i] <= z[i - 1]);
  assert.equal(z.at(-1), 14);
});

test('地図の各層は、読み込むデータを正しく指している', () => {
  const s = mapStyle({ type: 'vector', tiles: [] }, 'g');
  assert.equal(new Set(s.layers.map((l) => l.id)).size, s.layers.length);
  for (const l of s.layers) assert.ok(l.type === 'background' || (s.sources[l.source] && (s.sources[l.source].type === 'geojson' || l['source-layer'])), l.id);
});

test('回転の値は、記録と地図で別々に取り出せる', () => {
  const read = GSensor.prototype.takeTurn;
  const sensor = { turns: { record: [4, 8, 2], map: [4, 8, 2] } };
  assert.deepEqual(read.call(sensor), [2, 4]);
  assert.deepEqual(read.call(sensor, 'map'), [2, 4]);
  assert.equal(read.call(sensor, 'map'), null);
});
