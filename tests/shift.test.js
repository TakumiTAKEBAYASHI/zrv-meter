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
  for (const c of ['222012', '22232', '2223212331', '2E232101', '2F232103', '1003', '2701', '3101FF00', '1101', '14FFFFFF', '222321\r04', '22232104']) await assert.rejects(elm.command(c), c);
  assert.equal(sent.length, ALLOWED_DIDS.size);
  assert.ok(TARGETS.reduce((n, t) => n + t.dids.length, 0) < 80);
});

test('実車（シビック）の応答例: 複数フレームのモード22を組み立てる', async () => {
  const lines = ['18DAF11E1027622321CCC00C', '18DAF11E2100FC100000C080', '18DAF11E220000FE10000000', '18DAF11E2300000000000000', '18DAF11E24C0000000000000', '18DAF11E2500000000005555'];
  let reply = lines.join('\r');
  const t = { write: async (c) => t.onData(`${c.startsWith('AT') ? 'OK' : reply}\r\r>`) };
  const obd = new Obd(new ElmSession(t));
  const got = await obd.readDid('1E', '2321');
  assert.equal(got.length, 36);
  assert.deepEqual(got.slice(0, 5), [0xcc, 0xc0, 0x0c, 0x00, 0xfc]);
  reply = '18DAF11E037F223155555555';
  assert.equal(await obd.readDid('1E', '2321'), null);
  reply = 'NO DATA';
  assert.equal(await obd.readDid('1E', '2321'), undefined);
});

test('レンジを切り替えると、レンジを表す場所だけが見つかる', async () => {
  const { t, obd } = await demo();
  const probe = new ShiftProbe((e, d) => obd.readDid(e, d), parked);
  for (const r of RANGES) { t.range = r; await probe.read(r); }
  const [best, ...rest] = probe.changes();
  assert.deepEqual([best.ecu, best.did, best.at, best.kinds], ['10', '23E4', 2, 5]);
  assert.deepEqual(best.values.map((v) => v.value), [1, 2, 4, 8, 16, 1]);
  assert.ok(rest.every((c) => c.did === '7021' && c.at === 1)); // 揺れる値は出ない
  assert.match(probe.report(), /10-23E4 \[2\] P=01 R=02 N=04 D=08 B=10 P2=01/);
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
