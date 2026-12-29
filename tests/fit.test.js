import test from 'node:test';
import assert from 'node:assert/strict';
import { fit, leans, scene } from '../js/fit.js';

test('すべての点が枠に入り、広すぎも狭すぎもしない', () => {
  const px = (p, c) => { const k = 512 * 2 ** c.zoom, y = (l) => Math.log(Math.tan(Math.PI / 4 + (l * Math.PI) / 360)) / (2 * Math.PI); return [((p.lon - c.lon) / 360) * k, (y(p.lat) - y(c.lat)) * k]; };
  const points = [{ lat: 36.55, lon: 139.88 }, { lat: 36.57, lon: 139.9 }, { lat: 35.6586, lon: 139.7454 }], c = fit(points, 300, 200, [5, 16]);
  const all = points.map((p) => px(p, c));
  assert.ok(all.every(([x, y]) => Math.abs(x) <= 150.01 && Math.abs(y) <= 100.01));
  assert.ok(Math.max(...all.map(([, y]) => Math.abs(y))) > 99);
  assert.equal(fit([points[0], points[0]], 300, 200, [5, 16]).zoom, 16);
  assert.equal(fit([{ lat: 26, lon: 127 }, { lat: 45, lon: 145 }], 50, 50, [5, 16]).zoom, 5);
});

test('重なるピンだけを、左にあるものから左へ開く', () => {
  assert.deepEqual(leans([{ x: 0, y: 0 }, { x: 200, y: 0 }]), [0, 0]);
  assert.deepEqual(leans([{ x: 10, y: 0 }, { x: 0, y: 20 }, { x: 200, y: 0 }]), [36, -36, 0]);
  assert.deepEqual(leans([{ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }]), [-58, 0, 58]);
  assert.deepEqual(leans([null, { x: 1, y: 1 }]), [0, 0]);
});

test('遠くに固まった候補だけ、自車を入れずに写す', () => {
  const here = { lat: 35.68, lon: 139.75 }, a = { lat: 36.68, lon: 139.96 }, b = { lat: 36.69, lon: 139.97 }, c = { lat: 35.7, lon: 139.76 };
  assert.deepEqual([scene(here, [a, b]).length, scene(here, [c, a]).length, scene(here, [c]).length, scene(here, [a]).length], [2, 3, 2, 1]);
});
