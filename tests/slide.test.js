import test from 'node:test';
import assert from 'node:assert/strict';
import { settle, slide } from '../js/slide.js';

test('離したときは、近いほうへ。はじいたときは、その向きへ', () => {
  assert.equal(settle(0.3, 0), false);
  assert.equal(settle(0.7, 0), true);
  assert.equal(settle(0.2, 0.6), true);
  assert.equal(settle(0.8, -0.6), false);
});

function setup(skip) {
  const on = {}, area = {}, listen = (o) => (k, f) => { o[k] = f; };
  globalThis.addEventListener = listen(on);
  globalThis.requestAnimationFrame = (f) => { setImmediate(() => f(performance.now())); return 1; };
  globalThis.cancelAnimationFrame = () => {};
  let m = 0, opened = 0;
  slide({ addEventListener: listen(area) }, { get: () => m, set: (v) => { m = v; }, range: () => 100, still: { matches: true }, store: 'x', opened: () => { opened++; }, skip });
  const ev = (x, y, t) => ({ pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y, timeStamp: t });
  const click = () => { let stopped = false; area.click({ stopPropagation: () => { stopped = true; }, preventDefault() {} }); return stopped; };
  return { on, area, ev, click, get m() { return m; }, get opened() { return opened; }, idle: () => new Promise((r) => setTimeout(r, 20)) };
}

test('下へのスワイプで指についてきて開き、上で閉じる。タップとは区別する', async () => {
  const s = setup();
  s.area.pointerdown(s.ev(0, 100, 0));
  s.on.pointermove(s.ev(0, 105, 50));
  assert.equal(s.m, 0); // わずかな動きでは動かない
  s.on.pointermove(s.ev(2, 160, 400));
  assert.equal(s.m, 0.6);
  s.on.pointerup(s.ev(2, 160, 700));
  assert.equal(s.click(), true);
  await s.idle();
  assert.deepEqual([s.m, s.opened], [1, 1]);
  s.area.pointerdown(s.ev(0, 300, 1000));
  s.on.pointermove(s.ev(0, 270, 1030));
  s.on.pointerup(s.ev(0, 270, 1035));
  await s.idle();
  assert.equal(s.m, 0);
  s.area.pointerdown(s.ev(0, 300, 2000));
  s.on.pointerup(s.ev(0, 300, 2050));
  assert.equal(s.click(), false);
});

test('横の動きと、途中で中断された動きでは切り替わらない', async () => {
  const s = setup();
  s.area.pointerdown(s.ev(0, 100, 0));
  s.on.pointermove(s.ev(40, 110, 50));
  s.on.pointermove(s.ev(40, 300, 90));
  assert.equal(s.m, 0);
  s.area.pointerdown(s.ev(0, 100, 1000));
  s.on.pointermove(s.ev(0, 120, 1500));
  s.on.pointercancel(s.ev(0, 120, 1800));
  await s.idle();
  assert.equal(s.m, 0);
});

test('地図を動かす場所から始めた動きでは切り替わらない', async () => {
  const s = setup((e) => e.clientY < 300);
  s.area.pointerdown(s.ev(0, 100, 0));
  s.on.pointermove(s.ev(0, 190, 50));
  s.on.pointerup(s.ev(0, 190, 60));
  await s.idle();
  assert.equal(s.m, 0);
  s.area.pointerdown(s.ev(0, 320, 1000));
  s.on.pointermove(s.ev(0, 400, 1400));
  assert.equal(s.m, 0.8);
});
