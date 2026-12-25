import test from 'node:test';
import assert from 'node:assert/strict';
import { ElmSession, Obd } from '../js/elm.js';
import { DemoTransport, demoLamps } from '../js/demo.js';
import { LampProbe, STEPS, findChanges, otherReplies, parseFrames, report } from '../js/lamps.js';

test('途中で切れた行やエラー行を使わない', () => {
  const m = parseFrames('17C0000000001000005\r17C00000000010000\rBUFFER FULL\r17C0000000001000006<RX ERROR\r', 3);
  assert.deepEqual([...m.keys()], ['17C']);
  assert.equal(m.get('17C').length, 1);
});

test('操作ごとに変わる信号を見つける。カウンターは拾わない', () => {
  const rec = (byte4, n) => new Map([['17C', Array.from({ length: 16 }, (_, i) => [0, 0, 0, 0, byte4, 0, 0, i + n])]]);
  const c = findChanges({ base: rec(0, 0), brake: rec(1, 0), head: rec(0, 0), after: rec(0, 0) });
  assert.deepEqual(c, [{ step: 'brake', id: '17C', byte: 4, bit: 0, on: 1, ratio: 1, only: true, known: 'ブレーキスイッチ' }]);
});

test('ハイビーム中もつくヘッドライトの信号は、ヘッドライト固有とみなす', () => {
  const rec = (v) => new Map([['374', Array.from({ length: 5 }, () => [v])]]);
  const c = findChanges({ base: rec(0), brake: rec(0), head: rec(1), high: rec(3), after: rec(0) });
  assert.deepEqual(c.map((f) => [f.step, f.bit, f.only]).sort(), [['head', 0, true], ['high', 0, false], ['high', 1, true]]);
});

test('信号が流れていない端子では false。その後も普通に接続できる', async () => {
  const t = new DemoTransport({ latency: 1 });
  const elm = new ElmSession(t);
  const probe = new LampProbe(elm);
  assert.equal(await probe.open(), false);
  assert.match(report(probe.seen, []), /11bit: なし/);
  const obd = new Obd(new ElmSession(t));
  await obd.init();
  assert.equal(obd.byEcu.size, 6);
});

test('調査中に送るのはユニットの設定だけ', async () => {
  const t = new DemoTransport({ latency: 1, broadcast: true });
  const sent = [];
  const write = t.write.bind(t);
  t.write = (x) => { sent.push(x); return write(x); };
  const probe = new LampProbe(new ElmSession(t));
  assert.equal(await probe.open(), true);
  await probe.record();
  assert.ok(sent.every((x) => x === ' ' || x.startsWith('AT')), sent.join());
  assert.equal(STEPS.length, 7);
});

test('デモのランプ: 減速中と停車中はブレーキ、左右のウインカーは同時に出さない', () => {
  assert.equal(demoLamps(30000).brake, true);
  assert.equal(demoLamps(12000).brake, false);
  for (let ms = 0; ms < 40000; ms += 500) assert.ok(!(demoLamps(ms).left && demoLamps(ms).right));
});

test('ユニットが「聞くだけ」に対応していないことを、結果から見分けられる', async () => {
  assert.equal(otherReplies('?\r\n?\r\n', 3), '?×2');
  assert.equal(otherReplies('17C0000000001000005\rSTOPPED\r17C00000\r', 3), 'STOPPED×1 途中で切れたデータ×1');
  const probe = new LampProbe(new ElmSession(new DemoTransport({ latency: 1 })));
  await probe.open();
  const text = report(probe.seen, [], probe.notes);
  assert.match(text, /ATCAF0: OK/);
  assert.match(text, /ATMA\(11bit\): STOPPED/);
});
