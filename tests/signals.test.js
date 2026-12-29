import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { encode } from '../js/highway-data.js';
import { Signals } from '../js/signals.js';
import { turnsFrom } from '../js/turns.js';
import { sentence } from '../js/voice.js';

test('曲がる場所のいちばん近い信号の名前を付ける。離れた信号や、分岐・目的地には付けない', () => {
  const s = new Signals();
  s.fill({ n: '桜田門\n日比谷', p: encode([[35.6779, 139.7528], [35.6744, 139.7597], [35.7, 139.7]]) });
  const points = [[139.75, 35.6], [139.7529, 35.678], [139.76, 35.68], [139.7, 35.7], [139.7597, 35.6744]], run = [0, 1, 2, 3, 4];
  const step = (type, i) => ({ type, name: '道', way_points: [i, i] });
  const route = { turns: turnsFrom([step(0, 1), step(1, 2), step(0, 3), step(12, 4), step(10, 4)], run, points) };
  s.name(route);
  assert.deepEqual(route.turns.map((t) => t.cross ?? null), ['桜田門', '', '', null, null]);
  assert.equal(sentence({ ...route.turns[0], m: 290 }, 300), 'およそ300メートル先、桜田門を左折です。道に入ります。');
  assert.equal(sentence({ ...route.turns[1], m: 50 }, 'near'), 'まもなく、右折です。');
  assert.deepEqual(s.around(35.6779, 139.7528, 100).map((x) => x.s.name), ['桜田門']);
});

test('読めなくても止まらず、間を空けて読み直す', async () => {
  const s = new Signals(), old = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async () => { n++; throw new Error('圏外'); };
  await s.load(0); await s.load(1000); await s.load(31000);
  globalThis.fetch = old;
  assert.equal(n, 2);
  s.name({ turns: [{ spot: [1, 1], shape: 90 }] });
});

test('公開するデータで、よく知られた交差点が見つかる', () => {
  const s = new Signals();
  s.fill(JSON.parse(readFileSync(new URL('../data/signals.json', import.meta.url))));
  assert.ok(s.points.length > 50000, `${s.points.length}`);
  for (const [name, lat, lon] of [['桜田門', 35.6777, 139.7528], ['日比谷', 35.6747, 139.7597]]) assert.ok(s.around(lat, lon, 150).some((x) => x.s.name.includes(name)), name);
  assert.ok(s.points.every((p) => p.lat > 24 && p.lat < 45.7 && p.lon > 122 && p.lon < 146.5 && !/[가-힣а-яА-Я]/.test(p.name)));
});
