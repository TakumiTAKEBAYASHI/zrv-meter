import test from 'node:test';
import assert from 'node:assert/strict';
import { Recorder } from '../js/recorder.js';
import { Playback, parseLog } from '../js/playback.js';
import { fit, project } from '../js/map.js';
import { DemoGps } from '../js/demo.js';
import { METRICS } from '../js/metrics.js';

const memory = () => { const m = { trip: null, rows: [], calls: 0, add: async (trip, seq, rows) => { assert.equal(seq, m.calls++); m.trip = trip; m.rows.push(...rows); } }; return m; };
const asLog = (m) => parseLog(JSON.stringify({ format: 'zrv-meter-log', version: 1, ...m.trip, rows: m.rows }));

test('記録した値を、同じ時刻に同じ値として再生できる', async () => {
  const m = memory(), rec = new Recorder(m), T = 1_000_000;
  rec.start({ supported: new Set([0x0c, 0x0d, 0x9a]), demo: false }, T);
  const seen = [];
  for (let t = 0; t <= 20000; t += 100) {
    const at = T + t - (t % 250);
    const speed = Math.floor(t / 1000) * 3;
    const values = new Map([[0x0d, { at, value: speed }], [0x0c, { at, value: 0 }], [0x9a, { at, value: { volts: 263.16, amps: 3.1 } }]]);
    rec.tick(values, { lat: t / 1e5, long: -0.1 }, T + t);
    if (t % 1000 === 0) rec.place({ latitude: 35 + t / 1e7, longitude: 139, accuracy: 5 }, T + t);
    if (t % 1000 === 500) seen.push([t, speed]);
  }
  rec.flush(T + 20000);
  await rec.saving;
  assert.ok(m.calls >= 4, 'こまめに保存する');
  const p = new Playback(asLog(m));
  for (const [t, speed] of seen) assert.equal(p.value(0x0d, t), speed);
  assert.equal(p.value(0x0c, 15000), 0); // 変化しない値も残っている（EVマーク）
  const kw = METRICS.hybridPower.value((pid) => p.value(pid, 9000), p.supported);
  assert.ok(Math.abs(kw - 0.816) < 0.001);
  assert.ok(Math.abs(p.motion(10040).lat - 0.1) < 1e-9);
  p.correct(false);
  assert.ok(Math.abs(p.place(10500).lat - (35 + 10500 / 1e7)) < 1e-9); // 測位の間はなめらかに動く
  assert.ok(Math.abs(p.place(10500).heading) < 1e-6); // 北向き
  assert.ok(Math.abs(m.trip.km - (28.5 * 20) / 3600) < 0.005, String(m.trip.km));
  assert.equal(p.value(0x0d, 30000), null); // 途切れた後に古い値を出さない
  assert.equal(p.motion(30000), null);
});

test('接続前の古い値は記録しない。保存に失敗したら知らせる', async () => {
  const errors = [];
  const rec = new Recorder({ add: async () => { throw new Error('容量不足'); } }, (e) => errors.push(e.message));
  rec.start({ supported: [], demo: false }, 5000);
  rec.tick(new Map([[0x0d, { at: 4000, value: 50 }]]), null, 5100);
  assert.equal(rec.rows.length, 0);
  rec.place({ latitude: 35, longitude: 139, accuracy: 5 }, 5200);
  await rec.stop();
  assert.deepEqual(errors, ['容量不足']);
});

test('GPSが途切れた区間は線でつながず、誤差の大きい位置は使わない', () => {
  const row = (t, lat, acc = 5) => [t, 'p', lat, 139, acc];
  const p = new Playback({ start: 0, supported: [], rows: [row(0, 35), row(1000, 35.0001), row(2000, 36, 900), row(60000, 35.01), row(61000, 35.0101)] });
  assert.deepEqual(p.lines().map((l) => l.length), [2, 2]);
  assert.equal(p.place(30000).lat, 35.0001);
  assert.equal(p.place(30000).lost, true);
});

test('壊れたファイルや別のファイルは開かない', () => {
  for (const text of ['', '{}', 'ZR-V Meter 診断結果', '{"format":"zrv-meter-log"}']) assert.throws(() => parseLog(text), /走行記録のファイルではありません/);
  const p = new Playback({ start: 0, supported: [], rows: [null, [1], ['x', 13, 5], [5, 13, '<b>'], [6, 'p', 'a', 1], [7, 13, 40]] });
  assert.equal(p.value(13, 8), 40);
  assert.equal(p.place(8), null);
});

test('地図の座標が、OSMのタイル番号の計算と合う', () => {
  const [x, y] = project(35.6812, 139.7671, 15); // 東京駅
  assert.deepEqual([Math.floor(x / 256), Math.floor(y / 256)], [29105, 12903]);
  const gps = new DemoGps();
  const points = Array.from({ length: 400 }, (_, i) => { const c = gps.truth(i * 1000); return [i * 1000, 'p', c.latitude, c.longitude]; });
  const f = fit(points, 270, 300);
  for (const q of points) {
    const [px, py] = project(q[2], q[3], f.zoom);
    assert.ok(Math.abs(px - f.x * 2 ** f.zoom) < 135 && Math.abs(py - f.y * 2 ** f.zoom) < 150);
  }
});
