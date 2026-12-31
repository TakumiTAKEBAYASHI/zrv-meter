import test from 'node:test';
import assert from 'node:assert/strict';
import { insetDone } from '../js/inset.js';

test('余白: ページが内側に置かれているときだけ、アプリの余白をなくす', () => {
  assert.equal(insetDone(750, 62, 62, 874), true); // Bluefy、iPhone 16 Pro の横画面
  assert.equal(insetDone(874, 62, 62, 874), false); // 画面の端まで広がるブラウザー
  assert.equal(insetDone(402, 0, 0, 874), false); // 縦画面
  assert.equal(insetDone(667, 0, 0, 667), false); // ノッチのないiPhone
});
