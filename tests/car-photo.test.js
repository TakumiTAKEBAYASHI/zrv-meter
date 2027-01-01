import test from 'node:test';
import assert from 'node:assert/strict';
import { findCar } from '../js/car-photo.js';

// 明るい床に、暗いミラーとタイヤだけを置いた見本。x, y, k: 原点の位置と大きさ
const scene = (w, h, { x, y, k }, floor = 180) => (size) => {
  const s = size / Math.max(w, h), width = Math.round(w * s), height = Math.round(h * s), data = new Uint8ClampedArray(width * height);
  const parts = [[297.9, 792, 331, 813.7], [591, 792, 623.3, 814], [299.3, 990, 342, 1067], [574, 990, 616, 1067]];
  for (let j = 0; j < height; j++) for (let i = 0; i < width; i++) {
    const u = ((i + 0.5) / s - x) / k, v = ((j + 0.5) / s - y) / k;
    data[j * width + i] = (parts.some(([a, b, c, d]) => u > a && v > b && u < c && v < d) ? 15 : floor) + ((i * 7 + j * 13) % 9);
  }
  return { data, width, height };
};

test('スクロールの位置や大きさが違っても、車の位置が分かる', () => {
  for (const [w, h, spot] of [[1206, 2622, { x: 0, y: 0, k: 1.31 }], [1206, 2622, { x: 0, y: -420, k: 1.31 }], [1000, 900, { x: -520, y: -1650, k: 2.2 }]]) {
    const got = findCar(scene(w, h, spot), Math.max(w, h));
    assert.ok(got, `${w}x${h}`);
    for (const [u, v] of [[298, 754], [618, 1067]]) { // 車の両端でのずれ（画素）
      assert.ok(Math.abs(got.x + u * got.k - spot.x - u * spot.k) < 3 * spot.k && Math.abs(got.y + v * got.k - spot.y - v * spot.k) < 3 * spot.k, JSON.stringify(got));
    }
  }
});

test('車のない画像では、見つけたことにしない', () => {
  assert.equal(findCar((size) => ({ data: new Uint8ClampedArray(size * size).fill(200), width: size, height: size }), 1000), null);
  let seed = 3;
  const noise = (size) => ({ data: Uint8ClampedArray.from({ length: size * size }, () => (seed = (seed * 16807) % 2147483647) % 256), width: size, height: size });
  assert.equal(findCar(noise, 700), null);
});
