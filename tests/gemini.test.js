import test from 'node:test';
import assert from 'node:assert/strict';
import { isGeminiKey, readAnswer, understand } from '../js/gemini.js';
import { find } from '../js/places.js';

const answer = (o) => ({ candidates: [{ content: { parts: [{ text: 'x', thought: true }, { text: JSON.stringify(o) }] } }] });
const reply = (status, body) => ({ ok: status === 200, status, json: async () => body });
const with_ = async (f, run) => { const old = globalThis.fetch; globalThis.fetch = f; try { return await run(); } finally { globalThis.fetch = old; } };

test('返事を検索の言葉に直す。知らない種類や、余分な値は使わない', () => {
  assert.deepEqual(readAnswer(answer({ heard: ' 近くの  コンビニ ', kind: 'convenience', words: '', place: null })), { heard: '近くの コンビニ', words: '', place: '', kind: 'convenience' });
  assert.equal(readAnswer(answer({ kind: 'toString' })).kind, '');
  assert.throws(() => readAnswer({}), /読み取れません/);
  assert.deepEqual(['AIzaSyA', 'AQ.Ab8', 'eyJvcm', '5b3ce35'].map(isGeminiKey), [true, true, false, false]);
});

test('録音とキーを送り、混雑なら1度だけ送り直す。失敗の理由が分かる', async () => {
  const sent = [], wav = new Blob([new Uint8Array(70000).fill(7)]);
  const r = await with_(async (url, o) => { sent.push([url, o]); return sent.length === 1 ? reply(503, {}) : reply(200, answer({ heard: 'あ', kind: 'none', words: 'い', place: '' })); }, () => understand(wav, 'K'));
  assert.deepEqual([r.words, sent.length, sent[1][1].headers['x-goog-api-key']], ['い', 2, 'K']);
  assert.ok(!sent[1][0].includes('K?') && !sent[1][0].includes('key='));
  assert.equal(Buffer.from(JSON.parse(sent[1][1].body).contents[0].parts[1].inline_data.data, 'base64').length, 70000);
  for (const [s, b, why] of [[400, { error: { details: [{ reason: 'API_KEY_INVALID' }] } }, /キーを使えません/], [429, {}, /上限/], [400, {}, /400/]]) await assert.rejects(with_(async () => reply(s, b), () => understand(wav, 'K')), why);
});

const spot = (name, lat, lon) => ({ properties: { name }, geometry: { coordinates: [lon, lat] } });
test('種類・店名・別の場所の周りで探す', async () => {
  const asked = [], here = { lat: 36.5, lon: 139.8 };
  const web = async (url) => {
    const u = new URL(url), q = u.searchParams; asked.push(u.pathname + (q.get('q') ?? q.get('osm_tag')) + ' ' + q.get('lat'));
    if (u.pathname === '/reverse') return reply(200, { features: q.get('radius') === '5' && q.get('osm_tag') === 'amenity:car_wash' ? [] : [spot('ローソン', 36.6, 139.9), spot('セブン-イレブン', 36.52, 139.8), spot(undefined, 36.51, 139.8)] });
    return reply(200, { features: q.get('q') === 'なし' ? [] : [spot(q.get('q'), 36.56, 139.9)] });
  };
  await with_(web, async () => {
    assert.deepEqual((await find({ kind: 'convenience' }, here)).places.map((p) => p.name), ['コンビニ', 'セブン-イレブン', 'ローソン']); // 近い順
    const r = await find({ kind: 'convenience', words: 'セブンイレブン', place: '宇都宮駅' }, here);
    assert.deepEqual([r.places.map((p) => p.name), r.around, asked.at(-1)], [['セブン-イレブン'], '宇都宮駅', '/reverseshop:convenience 36.56']);
    assert.equal((await find({ kind: '', words: 'ラーメン', place: '' }, here)).places[0].name, 'ラーメン');
    assert.equal((await find({ kind: '', words: '', place: '東京タワー' }, null)).places[0].name, '東京タワー');
    assert.equal((await find({ kind: 'carwash' }, here)).places.length, 3); // 近くになければ広げる
    await assert.rejects(find({ kind: 'fuel' }, null), /現在地が分からない/);
    await assert.rejects(find({ kind: 'fuel', place: 'なし' }, here), /見つかりません/);
  });
});

test('駅名は、バス停や交番ではなく駅を基準にする。駅がなければ普通に探す', async () => {
  const web = async (url) => {
    const q = new URL(url).searchParams, rail = q.get('osm_tag') === 'railway:station';
    return reply(200, { features: q.get('q') === '氏家駅' ? (rail ? [spot('氏家', 36.68, 139.96)] : [spot('氏家駅前交番', 36.7, 139.9)]) : rail ? [spot('SL 東京駅', 35.3, 137)] : [spot('道の駅', 36.1, 139.1)] });
  };
  const at = async (place) => { const [p] = (await find({ kind: '', words: '', place }, null)).places; return [p.name, p.lat]; };
  await with_(web, async () => assert.deepEqual([await at('氏家駅'), await at('JR氏家駅'), await at('東京駅')], [['氏家駅', 36.68], ['氏家駅', 36.68], ['道の駅', 36.1]]));
});
