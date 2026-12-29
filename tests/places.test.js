import test from 'node:test';
import assert from 'node:assert/strict';
import { distanceText, fromGsi, fromPhoton, isAddress, merge, search, toward, addBranches, withBranch } from '../js/places.js';

const f = (name, lon, lat, rest = {}) => ({ geometry: { coordinates: [lon, lat] }, properties: { name, ...rest } });

test('距離と方角', () => {
  const a = { lat: 36, lon: 139 };
  assert.equal(Math.round(toward(a, { lat: 36.01, lon: 139 }).deg), 0);
  assert.equal(Math.round(toward(a, { lat: 36, lon: 139.01 }).deg), 90);
  assert.equal(Math.round(toward(a, { lat: 36, lon: 138.99 }).deg), 270);
  assert.ok(Math.abs(toward(a, { lat: 36.01, lon: 139 }).m - 1113) < 2);
  assert.deepEqual([44, 996, 1240, 23400].map(distanceText), ['40m', '1000m', '1.2km', '23km']);
});

test('住所らしい言葉だけを、住所の検索にも送る', () => {
  for (const q of ['宇都宮市本丸町1', '本丸町1-1', '東京都港区芝公園四丁目']) assert.ok(isAddress(q), q);
  for (const q of ['宇都宮駅', 'ベルモール', '道の駅うつのみや', '東京タワー']) assert.ok(!isAddress(q), q);
});

test('バス停などは後ろに回し、同じ場所の重なりはまとめ、日本の外は除く', () => {
  const list = fromPhoton({ features: [f('駅', 139.9, 36.5, { osm_value: 'bus_stop', state: '栃木県' }), f('店', 139.9, 36.5, { state: '栃木県', city: '宇都宮市' }), f('店', 139.901, 36.5), f('店', 140.5, 36.5), f('外', 13, 52), { geometry: { coordinates: [1, 1] }, properties: {} }] });
  const got = merge(list);
  assert.deepEqual(got.map((p) => p.name), ['店', '店', '駅']);
  assert.equal(got[0].detail, '栃木県 宇都宮市');
  assert.match(got[2].detail, /バス停/);
  assert.deepEqual(fromGsi(null), []);
});

test('検索: 現在地は約1km単位に丸めて送り、片方が失敗しても結果を出す', async () => {
  const urls = [], old = globalThis.fetch;
  globalThis.fetch = async (u) => { urls.push(new URL(u)); if (u.includes('gsi')) return { ok: false, status: 500 }; return { ok: true, json: async () => ({ features: [f('役所', 139.88, 36.55)] }) }; };
  try {
    assert.equal((await search('本丸町1-1', { lat: 36.123456, lon: 139.987654 }))[0].name, '役所');
    assert.equal(urls.length, 2);
    assert.equal(urls[1].searchParams.get('lat'), '36.12');
    assert.equal(urls[0].searchParams.get('lat'), null);
    assert.equal(urls[1].searchParams.get('lang'), 'default');
    urls.length = 0;
    await search('役所', null);
    assert.equal(urls.length, 1);
    globalThis.fetch = async (u) => { assert.ok(u.includes('gsi')); return { ok: true, json: async () => [{ geometry: { coordinates: [139.88, 36.55] }, properties: { title: '本丸町１番１号' } }] }; };
    assert.deepEqual((await search('本丸町1-1', null)).map((p) => p.name), ['本丸町１番１号']);
    globalThis.fetch = async () => { throw new Error('offline'); };
    await assert.rejects(search('役所', null));
  } finally { globalThis.fetch = old; }
});

test('店舗名を足す。重なりは省き、取れないときは元の名前のまま。同じ店は2度尋ねない', async () => {
  assert.deepEqual([withBranch('ENEOS', '氏家西SS'), withBranch('Esso', 'ESSO Express 下川俣SS'), withBranch('ENEOS不動前SS', '不動前SS'), withBranch('ローソン', undefined)], ['ENEOS 氏家西SS', 'ESSO Express 下川俣SS', 'ENEOS不動前SS', 'ローソン']);
  const old = globalThis.fetch, asked = [];
  globalThis.fetch = async (u) => { asked.push(new URL(u).searchParams.get('osm_ids')); return { ok: true, json: async () => [{ osm_type: 'node', osm_id: 1, extratags: { branch: '駅前店' } }, { osm_type: 'way', osm_id: 2, extratags: null }] }; };
  const places = [{ name: 'A', id: 'N1' }, { name: 'B', id: 'W2' }, { name: 'C', id: '' }];
  assert.deepEqual((await addBranches(places)).map((p) => p.name), ['A 駅前店', 'B', 'C']);
  await addBranches(places);
  assert.deepEqual(asked, ['N1,W2']);
  globalThis.fetch = async () => { throw new Error('圏外'); };
  assert.deepEqual((await addBranches([{ name: 'D', id: 'N9' }])).map((p) => p.name), ['D']);
  globalThis.fetch = old;
});
