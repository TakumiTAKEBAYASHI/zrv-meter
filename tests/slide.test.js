import test from 'node:test';
import assert from 'node:assert/strict';
import { settle, slide } from '../js/slide.js';

test('離したときは、近いほうへ。はじいたときは、その向きへ', () => {
  assert.equal(settle(0.3, 0), false);
  assert.equal(settle(0.7, 0), true);
  assert.equal(settle(0.2, 0.6), true);
  assert.equal(settle(0.8, -0.6), false);
});

function setup(skip, side) {
  const on = {}, area = {}, listen = (o) => (k, f) => { o[k] = f; };
  globalThis.addEventListener = listen(on);
  globalThis.requestAnimationFrame = (f) => { setImmediate(() => f(performance.now())); return 1; };
  globalThis.cancelAnimationFrame = () => {};
  let m = 0, opened = 0;
  slide({ addEventListener: listen(area) }, { get: () => m, set: (v) => { m = v; }, range: () => 100, still: { matches: true }, store: 'x', opened: () => { opened++; }, skip, side });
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

test('左右のスワイプは、指についてきて、離した向きの端まで進むか元へ戻る。地図を広げている間は使わない', async () => {
  const seen = []; let done = 0;
  const s = setup(null, { set: (o) => seen.push(o), done: () => { done++; }, range: () => 200 });
  const drag = async (x, ms, type = 'pointerup') => {
    s.area.pointerdown(s.ev(300, 100, 0));
    s.on.pointermove(s.ev(300 + x, 104, ms));
    s.on[type]({ ...s.ev(300 + x, 104, ms), type });
    await s.idle();
  };
  await drag(-120, 900);
  assert.deepEqual([seen, done, s.m, s.click()], [[-0.6], 1, 0, true]);
  await drag(40, 900);
  assert.deepEqual([seen.slice(1), done], [[0.2, 0], 1]); // 少しだけなら戻る
  await drag(40, 50);
  assert.equal(done, 2); // はじけば、短くても切り替わる
  await drag(160, 900, 'pointercancel');
  assert.equal(done, 2);
  s.area.pointerdown(s.ev(0, 0, 0)); s.on.pointermove(s.ev(0, 100, 900)); s.on.pointerup(s.ev(0, 100, 900));
  await s.idle();
  await drag(-160, 50);
  assert.deepEqual([s.m, done], [1, 2]);
});
