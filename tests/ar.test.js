import test from 'node:test';
import assert from 'node:assert/strict';
import { pointAt, projector, roadFrom } from '../js/ar.js';
import { DemoGps, demoRoute } from '../js/demo.js';
import { HeadingLearner, upFromAngles } from '../js/gforce.js';
import { nearest, track } from '../js/route.js';

const lens = { f: 800, cx: 500, cy: 250 };
const close = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≒ ${b}`);

test('まっすぐ立てると、遠くの正面が画面の中央、右の物が右、路面が下に見える', () => {
  for (const [angle, up] of [[0, [0, 1, 0]], [90, [1, 0, 0]], [-90, [-1, 0, 0]], [90, null]]) {
    const see = projector({ up, angle, ...lens });
    close(see([0, 100, 0]).x, 500); close(see([0, 100, 0]).y, 250);
    close(see([10, 100, 0]).x, 580);
    close(see([0, 10, -1.25]).y, 350);
    assert.equal(see([0, -10, 0]), null);
  }
});

test('カメラを下に向けると、地平線が画面の上へ動く', () => {
  // 縦持ちで beta が90度より小さいと、背面カメラは下を向く
  const see = projector({ up: upFromAngles(80, 0), angle: 0, ...lens });
  close(see([0, 1000, 0]).y, 250 - 800 * Math.tan((10 * Math.PI) / 180), 0.01);
  assert.equal(projector({ up: [0, 0, 1], angle: 0, ...lens }), null); // 机に寝かせた
});

test('左右に傾けると、地平線も傾く', () => {
  const t = (10 * Math.PI) / 180, see = projector({ up: [Math.sin(t), Math.cos(t), 0], angle: 0, ...lens });
  const a = see([-20, 100, 0]), b = see([20, 100, 0]);
  close((a.y - b.y) / (b.x - a.x), -Math.tan(t), 1e-6);
});

test('Gメーターが覚えた向きと、同じ向きに補正する', () => {
  const learner = new HeadingLearner(0.3); // 車の前 = 画面の奥から右へ0.3rad
  const ahead = learner.toCar({ lat: Math.sin(0.3), long: Math.cos(0.3), vert: 0 });
  close(ahead.long, 1); close(ahead.lat, 0);
  close(projector({ up: null, yaw: 0.3, ...lens })([0, 100, 0]).x, 500 + 800 * Math.tan(0.3));
});

test('道の形は今いる場所が原点になり、曲がり角は曲がる向きへ折れる', () => {
  const k = 111320 * Math.cos((35 * Math.PI) / 180);
  const route = track([[139, 35], [139, 35 + 200 / 111320], [139 + 200 / k, 35 + 200 / 111320]]);
  const road = roadFrom(route, 150);
  close(road.heading, 0, 0.001);
  close(road.at(150)[0], 0); close(road.at(180)[1], 30, 0.2);
  const [e, n] = road.at(300);
  close(e, 100, 0.5); close(n, 50, 0.5);
  assert.deepEqual(pointAt(route, 1e9), route.points.at(-1));
  assert.ok(road.at(route.run.at(-1) + 5).every(Number.isFinite));
});

test('デモの道は、デモの走る場所と重なる', () => {
  const route = demoRoute(), gps = new DemoGps();
  for (const ms of [10000, 60000, 150000]) {
    const p = gps.truth(ms), hit = nearest(route, { lat: p.latitude, lon: p.longitude });
    assert.ok(hit.off < 1, String(hit.off));
    close(hit.gone, gps.gone, 15);
  }
  assert.ok(route.turns.length >= 3);
});
