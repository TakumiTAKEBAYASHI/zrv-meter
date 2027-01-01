import test from 'node:test';
import assert from 'node:assert/strict';
import { demoLamps } from '../js/demo.js';
import { project } from '../js/car.js';

test('見下ろす視点: 遠いものほど小さく、画面の上に来る', () => {
  const near = project(100, 0, 0), far = project(100, 0, 2000);
  assert.ok(far[0] < near[0] && far[1] < near[1]);
});

test('デモのランプ: 減速中と停車中はブレーキ、左右のウインカーは同時に出さない', () => {
  assert.equal(demoLamps(30000).brake, true);
  assert.equal(demoLamps(12000).brake, false);
  for (let ms = 0; ms < 40000; ms += 500) assert.ok(!(demoLamps(ms).left && demoLamps(ms).right));
});
