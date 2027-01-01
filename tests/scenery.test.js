import test from 'node:test';
import assert from 'node:assert/strict';
import { demoSky, skyLook, sunNow } from '../js/scenery.js';
import { WEATHER_ICONS } from '../js/weather.js';

const light = (c) => c[0] * 0.3 + c[1] * 0.6 + c[2] * 0.1;

test('どの時間帯と天気でも、色が決まる', () => {
  for (const kind of [...Object.keys(WEATHER_ICONS), null, undefined, 'なぞ']) for (const rising of [true, false]) for (let h = -90; h <= 90; h += 0.5) {
    const { colors, night, day } = skyLook(h, rising, kind);
    assert.ok(colors.length === 3 && colors.flat().every((v) => v >= 0 && v <= 255), `${h} ${kind}`);
    assert.ok(night >= 0 && night <= 1 && day >= 0 && day <= 1);
    assert.ok(light(colors[0]) < 110); // 時刻の白い文字が読める暗さ
  }
});

test('昼は明るく夜は暗い。朝と夕方は色が違い、雨は晴れより暗い', () => {
  const low = (h, rising, kind) => skyLook(h, rising, kind).colors[2];
  assert.ok(light(low(40, true, 'sun')) > light(low(-30, false, 'moon')) * 2);
  assert.notDeepEqual(low(2, true, 'sun'), low(2, false, 'sun'));
  assert.ok(light(low(40, true, 'rain')) < light(low(40, true, 'sun')));
  for (let h = -20; h < 30; h += 0.1) assert.ok(Math.abs(light(low(h, false)) - light(low(h + 0.1, false))) < 4, `${h}`); // 急に変わらない
});

test('太陽の高さと、昇る側か沈む側か', () => {
  const at = (hour) => sunNow(Date.UTC(2026, 11, 31, hour - 9)); // 東京の時刻
  assert.ok(at(9).h > 15 && at(9).rising);
  assert.ok(at(15).h > 5 && !at(15).rising);
  assert.ok(at(23).h < -40);
});

test('デモの見本は、絵のある天気だけを順に出す', () => {
  const kinds = new Set();
  for (let t = 0; t < 300000; t += 3000) { const s = demoSky(t); assert.ok(WEATHER_ICONS[s.kind]); kinds.add(s.kind); }
  assert.equal(kinds.size, Object.keys(WEATHER_ICONS).length);
});
