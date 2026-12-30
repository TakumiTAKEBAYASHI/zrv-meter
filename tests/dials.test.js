import test from 'node:test';
import assert from 'node:assert/strict';
import { angle, buildDials, clockText, lowFor, onDial, share } from '../js/dials.js';

test('針の角度は、左下から右下まで', () => {
  assert.deepEqual([angle(0), angle(0.5), angle(1), angle(1.4), angle(-1)], [-135, 0, 135, 135, -135]);
});

test('時刻は24時間で、時の頭に0を付けない', () => {
  assert.deepEqual([clockText(new Date(2026, 0, 1, 9, 5)), clockText(new Date(2026, 0, 1, 0, 0)), clockText(new Date(2026, 0, 1, 21, 41))], ['9:05', '0:00', '21:41']);
});

test('システム出力の割合。回生は負、停車中は0、読めなければ出さない', () => {
  assert.deepEqual([share(67.5, 50, 135), share(-27, 50, 135), share(200, 90, 135), share(2, 0, 135), share(null, 50, 135)], [50, -20, 100, 0, null]);
});

test('停車中に接続したときだけ、針が一度振り切れて戻る。走行中や短い途切れでは振らない', () => {
  const made = [];
  const S = (tag, attrs = {}) => {
    const n = { attrs: { ...attrs }, style: {}, append() {}, setAttribute(k, v) { this.attrs[k] = v; }, classList: { toggle() {} } };
    made.push(n);
    return n;
  };
  const wired = {};
  const { move } = buildDials(S, (id, f) => { wired[id] = f; }, { dialsRpm: { max: 6000, redFrom: 5000 }, speedMax: 180, systemMax: 135 }, () => S('g'), () => S('g'));
  let now = 0;
  const real = performance.now;
  performance.now = () => now;
  // ms の間に、車速の針が指した一番大きい角度と、最後の角度
  const run = (kmh, ms) => {
    let top = -999, last = 0;
    for (let t = 0; t < ms; t += 20) {
      now += 20;
      wired.speed({}, kmh);
      move(20, false);
      last = Math.max(...made.filter((n) => /^rotate/.test(n.attrs.transform) && n.attrs.transform.includes(' 774 ')).map((n) => parseFloat(n.attrs.transform.slice(7))));
      top = Math.max(top, last);
    }
    return [top, last].map(Math.round);
  };
  try {
    run(null, 100);
    const [top, last] = run(0, 3000);
    assert.ok(top > 110 && last === -135, `${top} ${last}`);
    run(null, 1000);
    assert.deepEqual(run(0, 2000), [-135, -135]); // 短い途切れ
    run(null, 4000);
    assert.ok(run(60, 3000)[0] <= -45); // 走行中
    // システム出力の白い針。-40%が左端、100%が右端
    const pointer = (kW) => {
      wired.totalPower({}, kW);
      run(60, 3000);
      return Math.round(parseFloat(made.filter((n) => n.attrs.transform?.includes(' 226 ')).at(-1).attrs.transform.slice(7)));
    };
    assert.deepEqual([-54, 0, 67.5, 135].map(pointer), [-135, -58, 39, 135]);
  } finally { performance.now = real; }
});

test('円のないところかを見分ける。地図を背景にすると、円は小さく端へ寄る', () => {
  assert.deepEqual([onDial(226, 236, 0), onDial(774, 40, 0), onDial(500, 240, 0), onDial(500, 30, 0)], [true, true, false, false]);
  assert.deepEqual([onDial(150, 285, 1), onDial(400, 236, 0), onDial(400, 236, 1), onDial(150, 90, 1)], [true, true, false, false]);
  assert.equal(lowFor(500), 292);
  assert.deepEqual([onDial(150, 490, 1, 336), onDial(150, 150, 1, 336), onDial(150, 236, 0, 336)], [true, false, true]);
});
