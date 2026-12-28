import test from 'node:test';
import assert from 'node:assert/strict';
import { ElmSession, Obd } from '../js/elm.js';
import { DemoTransport } from '../js/demo.js';
import { ALLOWED_DIDS, RANGES, ShiftProbe, TARGETS } from '../js/shift-probe.js';

async function demo() {
  const t = new DemoTransport({ latency: 0 });
  const obd = new Obd(new ElmSession(t));
  await obd.init();
  await obd.optimize([0x0c, 0x0d, 0x2f, 0x9a]);
  return { t, obd };
}
const parked = async () => true;

test('モード22は候補だけ送れる。書き込みや診断の開始は送れない', async () => {
  const sent = [];
  const elm = new ElmSession({ write: async (c) => { sent.push(c.trim()); elm.transport.onData('NO DATA\r>'); } });
  for (const did of ALLOWED_DIDS) await elm.command(`22${did}`);
  assert.equal(sent.length, ALLOWED_DIDS.size);
  for (const c of ['22F190', '22F181', '227ABC', '225123', '222321', '22201', '2220012010', '2E200101', '2F200103', 'ATSHDBFFF1', '1003', '2701', '3101FF00', '1101', '14FFFFFF', '222001\r04', '22200104']) await assert.rejects(elm.command(c), c);
  assert.equal(sent.length, ALLOWED_DIDS.size);
  assert.ok(TARGETS.reduce((n, t) => n + t.dids.length, 0) < 200);
});

test('実車（シビック）の応答例: 複数フレームのモード22を組み立てる', async () => {
  const lines = ['18DAF11E1027622221CCC00C', '18DAF11E2100FC100000C080', '18DAF11E220000FE10000000', '18DAF11E2300000000000000', '18DAF11E24C0000000000000', '18DAF11E2500000000005555'];
  let reply = lines.join('\r');
  const t = { write: async (c) => t.onData(`${c.startsWith('AT') ? 'OK' : reply}\r\r>`) };
  const obd = new Obd(new ElmSession(t));
  const got = await obd.readDid('1E', '2221');
  assert.equal(got.length, 36);
  assert.deepEqual(got.slice(0, 5), [0xcc, 0xc0, 0x0c, 0x00, 0xfc]);
  reply = '18DAF11E037F223155555555';
  assert.equal(await obd.readDid('1E', '2221'), null);
  reply = 'NO DATA';
  assert.equal(await obd.readDid('1E', '2221'), undefined);
});

test('レンジを切り替えると、レンジを表す場所だけが見つかる', async () => {
  const { t, obd } = await demo();
  const probe = new ShiftProbe((e, d) => obd.readDid(e, d), parked);
  for (const r of RANGES) { t.range = r; await probe.read(r); }
  const [best, ...rest] = probe.changes();
  assert.deepEqual([best.ecu, best.did, best.at, best.kinds], ['28', '4004', 46, 4]);
  assert.deepEqual(best.values.map((v) => v.value), [0, 1, 2, 3, 0]);
  assert.ok(probe.found.some((f) => f.ecu === 'EF' && f.did === '2001'));
  assert.ok(rest.every((c) => c.did === '7021' && c.at === 1)); // 揺れる値は出ない
  assert.match(probe.report(), /28-4004 \[46\] P=00 R=01 N=02 D=03 P2=00/);
  t.range = null;
  assert.equal((await obd.read([0x0c, 0x0d])).size, 2); // 調査後も通常の読み取りに戻れる
});

test('P に戻しても値が戻らない場所は、レンジとみなさない', async () => {
  let n = 0;
  const probe = new ShiftProbe(async (ecu, did) => (ecu === '10' && did === '2321' ? [n, 7] : undefined), parked);
  for (const r of RANGES) { n++; await probe.read(r); }
  assert.deepEqual(probe.changes(), []);
});

test('走り出したら、すぐに止める', async () => {
  let asked = 0;
  const moving = new ShiftProbe(async () => { asked++; return null; }, async () => false);
  await assert.rejects(moving.read('P'), /停車中/);
  assert.equal(asked, 0);
  let checks = 0;
  const later = new ShiftProbe(async () => { asked++; return null; }, async () => ++checks < 4);
  await assert.rejects(later.read('P'), /停車中/);
  assert.ok(asked < 25);
  assert.equal(later.samples.length, 0);
});

test('実車（2023年式ZR-V）の応答例: DBEF 宛ての返事は 01 から来る', async () => {
  const sent = [];
  let reply = ['18DAF1011027622001068304', '18DAF1012100000000000037', '18DAF10122D2000000000000', '18DAF1012300023A00000000', '18DAF1012400130000000000', '18DAF1012500000000005555'].join('\r');
  const t = { write: async (c) => { sent.push(c.trim()); t.onData(`${c.startsWith('AT') ? 'OK' : reply}\r\r>`); } };
  const obd = new Obd(new ElmSession(t));
  const got = await obd.readDid('EF', '2001');
  assert.deepEqual(sent, ['ATSHDBEFF1', '222001']);
  assert.equal(got.length, 36);
  assert.deepEqual(got.slice(0, 3), [6, 0x83, 4]);
  reply = 'NO DATA';
  assert.equal(await obd.readDid('EF', '2010'), null); // 返事がなくても、残りの項目を続けて調べる
});

test('揺れるビットと同じバイトにあるレンジも見つかる', async () => {
  let range, n = 0;
  const probe = new ShiftProbe(async (ecu, did) => (ecu === '10' && did === '2612' ? [(RANGES.indexOf(range) % 4) << 4 | (n++ & 3)] : undefined), parked);
  for (range of RANGES) await probe.read(range);
  const [c] = probe.changes();
  assert.equal(c.mask, 0xfc);
  assert.equal(c.kinds, 4);
  assert.match(probe.report(), /10-2612 \[0\]&FC P=00 R=10 N=20 D=30 P2=00/);
});

test('途中で1回返事が抜けても、残りの項目を調べる', async () => {
  const probe = new ShiftProbe(async (ecu, did) => (ecu !== '28' || did === '4001' ? undefined : [1]), parked);
  await probe.read('P');
  assert.equal(probe.found.length, TARGETS.find((t) => t.ecu === '28').dids.length - 1);
});
