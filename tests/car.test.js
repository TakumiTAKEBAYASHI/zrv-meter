import test from 'node:test';
import assert from 'node:assert/strict';
import { project, rearDepth } from '../js/car.js';

test('見下ろす視点: 遠いものほど小さく、画面の上に来る', () => {
  const near = project(100, 0, 0), far = project(100, 0, 2000);
  assert.ok(far[0] < near[0] && far[1] < near[1]);
});

test('後ろ側の面: 屋根はバンパーより前にあり、角は丸く前へ回り込む', () => {
  assert.ok(rearDepth(621, 143) > rearDepth(621, 290) && rearDepth(621, 290) > rearDepth(621, 560));
  assert.ok(rearDepth(290, 350) > rearDepth(500, 350));
});
