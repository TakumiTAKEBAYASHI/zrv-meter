import test from 'node:test';
import assert from 'node:assert/strict';
import { WEATHER_ICONS, WEATHER_NAMES, Weather, weatherKind, weatherUrl } from '../js/weather.js';

const MIN = 60000, tick = () => new Promise((r) => setTimeout(r));
const reply = (current) => ({ ok: true, json: async () => ({ current }) });

test('天気の番号はすべて絵になる', () => {
  for (const c of [0, 1, 2, 3, 45, 48, 51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 71, 73, 75, 77, 80, 81, 82, 85, 86, 95, 96, 97, 99]) {
    for (const day of [0, 1]) { const k = weatherKind(c, day); assert.ok(WEATHER_ICONS[k] && WEATHER_NAMES[k], `${c}`); }
  }
  assert.deepEqual([weatherKind(0, 1), weatherKind(0, 0), weatherKind(63, 1), weatherKind(73, 1), weatherKind(40, 1)], ['sun', 'moon', 'rain', 'snow', null]);
});

test('送る位置は1kmほどに丸める', () => {
  const q = new URL(weatherUrl({ latitude: 35.681236, longitude: 139.767125 })).searchParams;
  assert.deepEqual([q.get('latitude'), q.get('longitude')], ['35.68', '139.77']);
});

test('10分ごとに尋ねる。使わない間は尋ねず、失敗したら2分後、古い値は消す', async () => {
  let asked = 0, answer = () => reply({ temperature_2m: -0.4, weather_code: 3, is_day: 1 });
  const w = new Weather(async () => ({ latitude: 35, longitude: 139 }), async () => { asked++; return answer(); });
  const at = async (m, ask = true) => { w.look(m * MIN, ask); await tick(); return w.look(m * MIN, false); };
  assert.equal(await at(1, false), null);
  assert.equal(asked, 0);
  assert.deepEqual([(await at(1)).temp, (await at(1)).kind, asked], [-0.4, 'cloud', 1]);
  await at(10.9); assert.equal(asked, 1);
  answer = () => ({ ok: false, status: 500 });
  assert.equal((await at(11)).temp, -0.4); assert.equal(asked, 2); // 失敗しても、前の値を出しておく
  await at(12); assert.equal(asked, 2);
  await at(13); assert.equal(asked, 3);
  assert.equal(await at(42, false), null);
});

test('位置情報が許可されていなければ、繰り返し尋ねない', async () => {
  let asked = 0;
  const w = new Weather(async () => { asked++; throw { code: 1 }; }, async () => assert.fail());
  for (const m of [1, 5, 60]) { assert.equal(w.look(m * MIN, true), null); await tick(); }
  assert.equal(asked, 1);
});
