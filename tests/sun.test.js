import test from 'node:test';
import assert from 'node:assert/strict';
import { sunAltitude, themeAt } from '../js/sun.js';

const jst = (s) => Date.parse(`${s}+09:00`), tokyo = [35.6581, 139.7414];

test('太陽の高さが、東京の暦の日の出・日の入り・南中と合う', () => {
  // 国立天文台の暦: 夏至 4:25〜19:00、冬至 6:47〜16:32
  for (const t of ['2026-06-21T04:25', '2026-06-21T19:00', '2026-12-22T06:47', '2026-12-22T16:32']) {
    assert.ok(Math.abs(sunAltitude(jst(t), ...tokyo) + 0.9) < 0.7, `${t} ${sunAltitude(jst(t), ...tokyo)}`);
  }
  assert.ok(Math.abs(sunAltitude(jst('2026-06-21T11:43'), ...tokyo) - 77.8) < 0.5);
});

test('昼は明るい、日の入りの前後は中間、夜は暗い', () => {
  const at = { lat: tokyo[0], lon: tokyo[1] }, on = (t) => themeAt(jst(`2026-12-28T${t}`), at);
  assert.deepEqual(['05:00', '06:50', '09:00', '12:00', '16:00', '16:36', '17:30', '23:00'].map(on), ['dark', 'dusk', 'light', 'light', 'light', 'dusk', 'dark', 'dark']);
  assert.equal(themeAt(jst('2026-12-28T12:00'), null), 'light');
  assert.equal(themeAt(jst('2026-12-28T16:55'), { lat: 26.2, lon: 127.7 }), 'light'); // 沖縄はまだ明るい
});
