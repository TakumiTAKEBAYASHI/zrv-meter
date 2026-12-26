import test from 'node:test';
import assert from 'node:assert/strict';
import { ElmSession, Obd } from '../js/elm.js';
import { DemoTransport } from '../js/demo.js';
import { LAMP_DIDS, LAMP_STEPS, LampProbe } from '../js/lamp-probe.js';

const parked = async () => true;

test('ブレーキ・左右のウインカー・ライトの場所を見つける', async (c) => {
  let n = 0;
  c.mock.method(Math, 'random', () => (n++ % 7) / 7); // 点滅と揺れを、毎回同じ並びで再現する
  const t = new DemoTransport({ latency: 0 });
  const obd = new Obd(new ElmSession(t));
  await obd.init();
  await obd.optimize([0x0c, 0x0d, 0x2f, 0x9a]);
  const probe = new LampProbe((e, d) => obd.readDid(e, d), parked);
  for (const { id } of LAMP_STEPS) { t.range = 'P'; t.lamp = id; await probe.read(id); }
  const text = probe.report();
  assert.match(text, /28-4004 \[15\]&01 ブレーキ\n/);
  assert.match(text, /60-7033 \[1\]&20 左~/);
  assert.match(text, /60-7033 \[1\]&10 右~/);
  assert.match(text, /60-7033 \[1\]&80 ライト(\n|$)/);
  assert.match(probe.report(true), /左 60 7033: FF20/); // 点いた瞬間と消えた瞬間の両方が残る
  assert.match(probe.report(true), /左 60 7033: FF00/);
});

test('消灯に戻しても戻らない値や、消灯中に揺れる値は出さない', async () => {
  let step = 0, n = 0;
  const probe = new LampProbe(async (ecu, did) => (ecu === '28' && did === '4000' ? [step, n++ & 1] : null), parked);
  for (const { id } of LAMP_STEPS) { step = id === 'off' ? 0 : 1; await probe.read(id); }
  assert.deepEqual(probe.changes(), []);
});

test('まぎらわしい変化より、1つの操作だけで変わるものを先に出す', async () => {
  let id;
  const on = (...ids) => (ids.includes(id) ? 1 : 0);
  const probe = new LampProbe(async (ecu, did) => (ecu === '28' && did === '4000' ? [on('brake', 'left', 'right'), on('light')] : null), parked);
  for (const s of LAMP_STEPS) { id = s.id; await probe.read(id); }
  assert.deepEqual(probe.changes().map((c) => c.at), [1, 0]);
});

test('停車中と確認できなければ、何も読まない', async () => {
  const probe = new LampProbe(async () => assert.fail(), async () => false);
  await assert.rejects(probe.read('off'), /停車中/);
});

test('調べる項目は、車台番号などを含まない決まった範囲だけ', () => {
  assert.ok(LAMP_DIDS.size < 280);
  for (const d of LAMP_DIDS) assert.match(d, /^(400[0-7]|70[0-9A-C][0-9A-F]|80[01][0-9A-F]|000[1-9A-F])$/);
});
