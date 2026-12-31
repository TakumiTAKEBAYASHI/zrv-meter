import test from 'node:test';
import assert from 'node:assert/strict';
import { ElmSession, Obd } from '../js/elm.js';
import { DemoTransport } from '../js/demo.js';
import { METRICS } from '../js/metrics.js';
import { TRIP } from '../js/pids.js';
import { Playback } from '../js/playback.js';
import { Poller } from '../js/poller.js';
import { Trip, fuelFlow, fuelPids } from '../js/trip.js';

const CAR = new Set([0x0c, 0x0d, 0x34, 0x66]);
const near = (a, b, e = 0.05) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
// MAF から 0.001 L/秒 になる空気量
const AIR = 0.001 * 745 * 14.7;
const state = (kmh, rpm, air = AIR, lambda = 1) => (p) => ({ 0x0d: kmh, 0x0c: rpm, 0x66: air, 0x34: lambda })[p] ?? null;
const run = (trip, v, from, seconds) => { for (let s = 0; s <= seconds; s++) trip.tick(v, CAR, from + s * 1000); return from + seconds * 1000; };
const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) }; };

test('燃費とEV比率を、距離と使った燃料から求める', () => {
  const trip = new Trip();
  assert.deepEqual(trip.result, { system: null, engine: null, ev: null });
  let t = run(trip, state(60, 0), 0, 360); // EVで6km
  assert.equal(trip.result.system, 99.9); // まだ燃料を使っていない
  assert.equal(trip.result.engine, null);
  near(trip.result.ev, 100);
  t = run(trip, state(60, 2000), t, 240); // エンジンで4km、0.24L
  near(trip.result.system, 10 / 0.24, 0.3);
  near(trip.result.engine, 4 / 0.24, 0.3);
  near(trip.result.ev, 60, 0.3);
  run(trip, state(0, 1200), t, 100); // 停車中の発電の燃料も数える
  near(trip.result.engine, 4 / 0.34, 0.3);
});

test('燃料カット中と、空燃比のずれを反映する', () => {
  near(fuelFlow(state(60, 2000), CAR) * 1000, 1, 1e-6);
  near(fuelFlow(state(60, 2000, AIR, 0.8), CAR) * 1000, 1.25, 1e-6);
  assert.equal(fuelFlow(state(60, 2000, AIR, 2), CAR), 0);
  assert.equal(fuelFlow(() => null, CAR), null);
  assert.deepEqual(fuelPids(new Set([0x0c])), []);
  assert.deepEqual(fuelPids(new Set([0x5e, 0x66])), [0x5e]);
});

test('受信が途切れた間は、距離も燃料も数えない', () => {
  const trip = new Trip();
  const t = run(trip, state(60, 2000), 0, 60);
  const before = { ...trip.sum };
  trip.tick(state(60, 2000), CAR, t + 60000);
  assert.equal(trip.sum.km, before.km);
  assert.equal(trip.sum.liters, before.liters);
  const lost = new Trip();
  run(lost, state(60, 2000, null), 0, 60); // 空気量だけ読めない間も同じ
  assert.equal(lost.sum.km, 0);
});

test('つなぎ直しや開き直しでは続きから、30分空いたら0から数える', () => {
  const kept = store(), first = new Trip(kept, 0);
  const t = run(first, state(60, 2000), 0, 120);
  first.save(t);
  assert.deepEqual(new Trip(kept, t + 20 * 60000).sum, first.sum);
  assert.equal(new Trip(kept, t + 30 * 60000).sum.km, 0);
  first.tick(state(60, 2000), CAR, t + 30 * 60000);
  assert.equal(first.sum.km, 0);
  kept.setItem('zrv-trip', '{"km":"x"');
  assert.equal(new Trip(kept, t).sum.km, 0);
});

test('仮想の車で、読み取りと記録の再生の両方に値が出る', async (c) => {
  const t = new DemoTransport({ latency: 0 });
  const obd = new Obd(new ElmSession(t));
  await obd.init();
  const ids = ['systemEconomy', 'engineEconomy', 'evShare'];
  const pids = [...new Set(ids.flatMap((id) => METRICS[id].pids(obd.supported)))];
  assert.deepEqual(pids.sort(), [...CAR].sort());
  await obd.optimize(pids);
  c.mock.timers.enable({ apis: ['Date'], now: t.start });
  const poller = new Poller(obd, pids, new Trip());
  const rows = [];
  for (let i = 0; i < 320; i++) {
    c.mock.timers.tick(250);
    await poller.cycle();
    for (const [pid, s] of poller.values) if (s.at === Date.now()) rows.push([s.at - t.start, pid, s.value]);
  }
  const live = ids.map((id) => METRICS[id].value((p) => poller.get(p), obd.supported));
  assert.ok(live.every((v) => v > 0), String(live));
  assert.ok(live[1] < live[0]);
  const play = new Playback({ start: t.start, supported: [...obd.supported], rows });
  ids.forEach((id, i) => near(METRICS[id].value((p) => play.value(p, 80000), play.supported), live[i], 0.01));
  assert.equal(play.value(TRIP, 0), null);
});

test('燃料を求められない車では、燃費は出さずEV比率だけ出す', () => {
  const s = new Set([0x0c, 0x0d]), v = (p) => (p === TRIP ? { system: 99.9, engine: null, ev: 40 } : null);
  assert.equal(METRICS.systemEconomy.value(v, s), null);
  assert.deepEqual(METRICS.systemEconomy.pids(s), []);
  assert.equal(METRICS.evShare.value(v, s), 40);
});
