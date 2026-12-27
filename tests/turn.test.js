import test from 'node:test';
import assert from 'node:assert/strict';
import { ElmSession, Obd } from '../js/elm.js';
import { DemoTransport } from '../js/demo.js';
import { TURN_STEPS, TurnProbe } from '../js/turn-probe.js';

const parked = async () => true;

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

test('部品番号から車体のコンピューターを見つけて調べ、左右はハザードで変わった項目だけを読む', async () => {
  const asked = [];
  let id, n = 0;
  const lit = { left: 0x40, right: 0x80, hazard: 0xc0 };
  const probe = new TurnProbe(async (ecu, did) => {
    asked.push(`${ecu} ${did}`);
    if (did === 'F181') return { B7: ascii('38809-3W0-J010\0\0'), 53: ascii('77959-3W0-J010') }[ecu] ?? (ecu === '60' ? null : undefined);
    if (did === 'F112') return ascii('78109-3W0-J010');
    if (ecu === 'B7') return did === '5110' ? [1, 2] : did === '5163' ? [0x11, n++ % 2 ? lit[id] ?? 0 : 0] : null;
    return ecu === '60' ? (did === '7F03' ? [7] : null) : undefined;
  }, parked, { span: 0 });
  for (const s of TURN_STEPS) { id = s.id; asked.length = 0; await probe.read(id); assert.equal(probe.finished, ''); if (id === 'off') assert.ok(!asked.some((a) => /^53 [2-8]/.test(a))); }
  assert.deepEqual([...new Set(asked)], ['B7 5163']);
  assert.deepEqual(probe.changes().map((x) => [x.ecu, x.did, x.at, x.mask, x.how.map((h) => h.step).join()]), [['B7', '5163', 1, 0x80, 'hazard,right'], ['B7', '5163', 1, 0x40, 'hazard,left']]);
  assert.match(probe.report(), /53=77959-3W0-J010 60=78109-3W0-J010 B7=38809-3W0-J010/);
  assert.match(probe.report(), /調べた番号: 60 3888個・B7 \d+個（答えた項目 3件）/);
});

test('メーターは 7FFF まで抜けなく読む。車台番号や決めた範囲の外は読まない', async () => {
  const asked = [];
  const probe = new TurnProbe(async (ecu, did) => { asked.push([ecu, did]); return ecu === '60' ? (did === '7ABC' ? [5] : null) : undefined; }, parked, { span: 0 });
  for (const id of ['off', 'hazard', 'off2']) await probe.read(id);
  assert.match(probe.finished, /見つからなかった/);
  const meter = new Set(asked.filter(([ecu]) => ecu === '60').map(([, did]) => did));
  for (let n = 0x70d0; n <= 0x7fff; n++) assert.ok(meter.has(n.toString(16).toUpperCase()));
  for (const [ecu, did] of asked) { assert.ok(!['01', '10', 'EF', 'F1'].includes(ecu)); assert.match(did, /^([2-8]...|F181|F112)$/); }
  assert.ok(asked.length < 4200, `${asked.length}`);
});

test('返事が途切れたら、長く待ち続けずに記録を残す', async () => {
  const probe = new TurnProbe(async () => undefined, parked, { span: 0 });
  await probe.read('off');
  assert.match(probe.report(), /60 12個（返事が途切れて中断）/);
});

test('読み始めが消えている瞬間でも、点滅を見落とさない', async () => {
  let id, start;
  const lit = { left: 0x40, right: 0x80, hazard: 0xc0 };
  const probe = new TurnProbe(async (ecu, did) => {
    if (id !== 'off') await new Promise((r) => setTimeout(r, 60)); // 実車の返事の速さ
    if (ecu !== '60') return undefined;
    if (did !== '7123') return null;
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
  await assert.rejects(elm.command('22F181'));
  elm.wide = true;
  await elm.command('22F181');
  t.lamp = 'left';
  assert.equal((await obd.readDid('4A', '5123'))[0], 0x11);
  for (const c of ['22F190', '229000', '221000', '2E5123', '2F5123', '3101FF00', '1003', '2701', '225123\r04']) await assert.rejects(elm.command(c), c);
  elm.wide = false;
  await assert.rejects(elm.command('225123'));
});
