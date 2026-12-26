import test from 'node:test';
import assert from 'node:assert/strict';
import { Voice, sentence } from '../js/voice.js';

function setup() {
  const said = [];
  const voice = new Voice({ speak: (u) => { said.push(u.text); u.onend?.(); }, cancel: () => said.push('(停止)'), getVoices: () => [{ lang: 'ja_JP' }] }, (text) => ({ text }));
  return { said, voice };
}
const drive = (voice, route, turn, kmh, from) => { for (let m = from; m > 0; m -= kmh / 3.6 / 5) voice.update(route, { ...turn, m }, kmh, (from - m) * 1000); };
const turn = { at: 5000, text: '左折', name: '桜田通り', then: '右折' };

test('町なかでは300m手前と直前、速い道では1km・500m・直前に、1回ずつ話す', () => {
  const a = setup();
  drive(a.voice, {}, turn, 40, 1500);
  assert.deepEqual(a.said, ['ルート案内を始めます。', 'およそ300メートル先、左折です。桜田通りに入ります。', 'まもなく、左折です。その先、右折です。']);
  const b = setup();
  drive(b.voice, {}, { ...turn, name: '', then: '' }, 100, 1500);
  assert.deepEqual(b.said.slice(1), ['およそ1キロ先、左折です。', 'およそ500メートル先、左折です。', 'まもなく、左折です。']);
});

test('曲がってすぐ次が近いときは、直前だけ話す', () => {
  const { said, voice } = setup();
  drive(voice, {}, turn, 30, 150);
  assert.deepEqual(said.slice(1), ['まもなく、左折です。その先、右折です。']);
});

test('引き直し・目的地の取り消し・オフ', () => {
  const { said, voice } = setup();
  voice.update({}, null, 30);
  voice.update({}, null, 30);
  voice.update(null, null, 30);
  assert.deepEqual(said.splice(0), ['ルート案内を始めます。', 'ルートを引き直しました。', '(停止)']);
  voice.set(false);
  said.length = 0;
  drive(voice, {}, turn, 40, 400);
  assert.deepEqual(said, []);
});

test('予告は前の話を待つ。直前の案内は待たない', () => {
  const said = [], voice = new Voice({ speak: (u) => said.push(u.text), cancel() {} }, (text) => ({ text }));
  const route = {};
  voice.update(route, { ...turn, m: 290 }, 40, 0);
  voice.update(route, { ...turn, m: 280 }, 40, 1000);
  assert.equal(said.length, 1);
  voice.update(route, { ...turn, m: 70 }, 40, 2000);
  assert.match(said[1], /^まもなく/);
});

test('すべての案内を、読める文にする。読み上げがなくても止まらない', () => {
  assert.equal(sentence({ m: 290, text: 'ロータリー 2番目の出口', name: '' }, 300), 'およそ300メートル先、ロータリー、2番目の出口です。');
  assert.equal(sentence({ m: 50, text: '目的地' }, 'near'), 'まもなく、目的地です。');
  const none = new Voice(null);
  none.unlock();
  drive(none, {}, turn, 40, 400);
});
