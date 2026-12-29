import test from 'node:test';
import assert from 'node:assert/strict';
import { angle, share } from '../js/dials.js';

test('針の角度は、左下から右下まで', () => {
  assert.deepEqual([angle(0), angle(0.5), angle(1), angle(1.4), angle(-1)], [-135, 0, 135, 135, -135]);
});

test('システム出力の割合。回生は負、停車中は0、読めなければ出さない', () => {
  assert.deepEqual([share(67.5, 50, 135), share(-27, 50, 135), share(200, 90, 135), share(2, 0, 135), share(null, 50, 135)], [50, -20, 100, 0, null]);
});
