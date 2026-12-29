import test from 'node:test';
import assert from 'node:assert/strict';
import { askReason, listenAndFind, spoken } from '../js/map-ask.js';
import { Voice } from '../js/voice.js';

test('結果を声で伝える文', () => {
  const here = { lat: 36, lon: 139 }, p = [{ name: 'エネオス', lat: 36.0072, lon: 139 }, { name: 'コスモ', lat: 36.1, lon: 139 }];
  assert.equal(spoken(p, here), '2件あります。1件目は、エネオス、800メートル先です。');
  assert.equal(spoken([p[1]], here), 'コスモ、11キロ先です。');
  assert.equal(spoken([p[1]], null), 'コスモです。');
  assert.equal(spoken([], here), '見つかりませんでした。');
});

test('聞き取れない・場所が分からないときは、探さずに理由を伝える', async () => {
  const hear = (r) => ({ hear: async () => r }), none = { words: '', kind: '', place: '' };
  await assert.rejects(listenAndFind(hear({ heard: '', ...none }), () => null, null, () => {}), /聞き取れません/);
  await assert.rejects(listenAndFind(hear({ heard: 'おはよう', ...none }), () => null, null, () => {}), /おはよう.*分かりません/);
  assert.match(askReason(new Error('HTTP 500')), /通信状況/);
  assert.equal(askReason(new Error('理由')), '理由');
});

test('録音している間は曲がり角を話さず、終わってから話す', () => {
  const said = [], v = new Voice({ speak: (u) => { said.push(u.text); u.onend?.(); }, cancel() {} }, (text) => ({ text })), route = {}, next = { at: 1, m: 290, text: '左折' };
  v.update(route, null, 40);
  v.hushed = true; v.update(route, next, 40);
  assert.equal(said.length, 1);
  v.hushed = false; v.update(route, next, 40);
  assert.match(said[1], /左折/);
});

test('同じ名前が並ぶときだけ、町名も声で伝える', () => {
  const p = (name, area) => ({ name, area, lat: 36.0072, lon: 139 }), here = { lat: 36, lon: 139 };
  assert.equal(spoken([p('エネオス', '城東一丁目'), p('エネオス', '簗瀬')], here), '2件あります。1件目は、エネオス、城東一丁目、800メートル先です。');
  assert.equal(spoken([p('エネオス 氏家西SS', '氏家'), p('エネオス', '簗瀬')], here), '2件あります。1件目は、エネオス 氏家西SS、800メートル先です。');
});
