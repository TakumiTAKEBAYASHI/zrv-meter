import test from 'node:test';
import assert from 'node:assert/strict';
import { fit, leans } from '../js/fit.js';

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
