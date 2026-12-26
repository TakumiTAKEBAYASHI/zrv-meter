import test from 'node:test';
import assert from 'node:assert/strict';
import { ElmSession, Obd } from '../js/elm.js';
import { DemoTransport } from '../js/demo.js';
import { TURN_STEPS, TurnProbe } from '../js/turn-probe.js';

const parked = async () => true;

test('知らないコンピューターからウインカーを見つけ、左右はハザードで変わった項目だけを読む', async (c) => {
  let n = 0;
  c.mock.method(Math, 'random', () => (n++ % 7) / 7);
  const asked = [];
  let id;
  const lit = { left: 0x40, right: 0x80, hazard: 0xc0 };
  const probe = new TurnProbe(async (ecu, did) => {
    asked.push(`${ecu} ${did}`);
    if (ecu !== '4A' && ecu !== '28') return undefined;
    if (ecu === '4A' && did === '5100') return [1, 2];
    if (ecu === '4A' && did === '5123') return [0x11, Math.random() < 0.5 ? lit[id] ?? 0 : 0];
    return ecu === '28' && did === '4101' ? [n++ & 255] : null;
  }, parked);
  for (const s of TURN_STEPS) { id = s.id; asked.length = 0; await probe.read(id); assert.equal(probe.finished, ''); }
  assert.ok(asked.includes('4A 5123') && !asked.includes('4A 5100') && new Set(asked).size < 3); // 揺れる値が残ることはある
  const [a, b] = probe.changes();
  assert.deepEqual([a, b].map((x) => [x.ecu, x.did, x.at, x.how.map((h) => h.step).join()]), [['4A', '5123', 1, 'hazard,right'], ['4A', '5123', 1, 'hazard,left']]);
  assert.match(probe.report(), /コンピューター: 28 4A（答えた項目 3件）/);
  assert.match(probe.report(), /4A-5123 \[1\]&40 ハザード~ 左~/);
});

test('ハザードで変わる項目がなければ、そこで終わる。走行用のコンピューターと F000 台は読まない', async () => {
  const asked = [];
  const probe = new TurnProbe(async (ecu, did) => { asked.push([ecu, did]); return ecu === '28' ? (did === '4100' ? [5] : null) : undefined; }, parked);
  for (const id of ['off', 'hazard', 'off2']) await probe.read(id);
  assert.match(probe.finished, /見つからなかった/);
  for (const [ecu, did] of asked) { assert.ok(!['01', '10', 'EF', 'F1'].includes(ecu)); assert.match(did, /^[2-8]/); }
  assert.ok(asked.length < 1200, `${asked.length}`);
});

test('読み始めが消えている瞬間でも、点滅を見落とさない', async () => {
  let id, start;
  const lit = { left: 0x40, right: 0x80, hazard: 0xc0 };
  const probe = new TurnProbe(async (ecu, did) => {
    if (id !== 'off') await new Promise((r) => setTimeout(r, 60)); // 実車の返事の速さ
    if (ecu !== '4A') return undefined;
    if (did === '5100') return [1]; // 近くに返事があると、周りも調べる
    if (did !== '5123') return null;
    start ??= performance.now();
    return [Math.floor((performance.now() - start) / 400) % 2 ? lit[id] ?? 0 : 0]; // 消灯から始まる
  }, parked);
  for (const s of TURN_STEPS) { id = s.id; start = undefined; await probe.read(id); }
  assert.deepEqual(probe.changes().map((x) => [x.mask, x.how.map((h) => h.step + (h.blink ? '~' : '')).join()]), [[0x80, 'hazard~,right~'], [0x40, 'hazard~,left~']]);
});

test('途中で動き出したら止める', async () => {
  let n = 0;
  await assert.rejects(new TurnProbe(async () => undefined, async () => ++n < 4).read('off'), /停車中/);
  assert.equal(n, 4); // 続きを読まない
});

test('広い範囲の読み取りは、調べている間だけ許す。読み取り以外は許さない', async () => {
  const t = new DemoTransport({ latency: 0 });
  const elm = new ElmSession(t), obd = new Obd(elm);
  await obd.init();
  await assert.rejects(elm.command('225123'));
  elm.wide = true;
  t.lamp = 'left';
  assert.equal((await obd.readDid('4A', '5123'))[0], 0x11);
  for (const c of ['22F190', '229000', '221000', '2E5123', '2F5123', '3101FF00', '1003', '2701', '225123\r04']) await assert.rejects(elm.command(c), c);
  elm.wide = false;
  await assert.rejects(elm.command('225123'));
});
