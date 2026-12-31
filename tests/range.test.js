import test from 'node:test';
import assert from 'node:assert/strict';
import { ElmSession, Obd } from '../js/elm.js';
import { DemoTransport } from '../js/demo.js';
import { METRICS, lampsFrom } from '../js/metrics.js';
import { BRAKE, LIGHT, ODO, RANGE, REACH } from '../js/pids.js';
import { Playback } from '../js/playback.js';
import { Poller } from '../js/poller.js';
import { Recorder } from '../js/recorder.js';

const PIDS_USED = [0x0c, 0x0d, 0x2f, 0x9a];
async function demo(options) {
  const t = new DemoTransport({ latency: 0, ...options });
  const obd = new Obd(new ElmSession(t));
  await obd.init();
  await obd.optimize(PIDS_USED);
  await obd.findRange();
  return { t, obd };
}
// 実車の応答をISO-TPの行に分ける
const frames = (hex, did = '4004', ecu = '28') => {
  const b = `62 ${did} ${hex}`.replace(/ /g, '');
  const len = b.length / 2;
  const out = [`18DAF1${ecu}1${len.toString(16).padStart(3, '0')}${b.slice(0, 12)}`];
  for (let i = 12, n = 1; i < b.length; i += 14, n++) out.push(`18DAF1${ecu}2${(n & 15).toString(16)}${b.slice(i, i + 14).padEnd(14, '5')}`);
  return out.join('\r').toUpperCase();
};

test('実車（2023年式ZR-V）の値から、P R N D を読み取る', async () => {
  const real = (r, p) => `0000FFFFFFFC7A7E000000000F00FF01FF00FF00${p}000000000F0030300F000F00FF0100000007000002000${r}000080F8000000D900`;
  let reply;
  const t = { write: async (c) => t.onData(`${c.startsWith('AT') ? 'OK' : reply}\r\r>`) };
  const obd = new Obd(new ElmSession(t));
  for (const [r, p] of [[0, '817A8181'], [1, '81798181'], [2, '81798181'], [3, '81798181'], [0, '80788080']]) {
    reply = frames(real(r, p));
    assert.equal(await obd.readRange(), r);
  }
  reply = 'NO DATA';
  assert.equal(await obd.readRange(), null);
  await obd.findRange();
  assert.ok(!obd.supported.has(RANGE)); // 読めない車では、対応項目に入れない
});

test('低速では約1秒ごと、走行中は間隔をあけて読む。ほかの項目も読み続ける', async (c) => {
  const { t, obd } = await demo();
  t.range = 'R';
  c.mock.timers.enable({ apis: ['Date'], now: 5e12 });
  const poller = new Poller(obd, [...PIDS_USED, RANGE]);
  let reads = 0, speed = 0;
  const read = obd.read.bind(obd), readBody = obd.readBody.bind(obd);
  obd.read = async (p) => { const got = await read(p); got.set(0x0d, [speed]); return got; };
  obd.readBody = () => { reads++; return readBody(); };
  const run = async () => { reads = 0; for (let i = 0; i < 40; i++) { c.mock.timers.tick(250); await poller.cycle(); } return reads; };
  assert.equal(await run(), 10);
  assert.equal(METRICS.shiftRange.value((p) => poller.get(p), obd.supported), 1);
  speed = 60;
  assert.equal(await run(), 4);
  assert.ok(poller.get(0x0c) != null && poller.get(0x9a) != null);
  c.mock.timers.tick(7000);
  assert.equal(poller.get(RANGE), null); // 古いレンジは出し続けない
});

test('読めない車では、レンジを尋ねない', async () => {
  const { obd } = await demo({ bits: 11 });
  assert.ok(!obd.supported.has(RANGE));
  obd.readBody = obd.readLight = () => assert.fail();
  await new Poller(obd, [...PIDS_USED, RANGE]).cycle();
});

test('レンジを記録し、再生でも取り出せる。以前の記録では null', async () => {
  const saved = [];
  const r = new Recorder({ add: async (trip, seq, rows) => saved.push(...rows) });
  r.start({ supported: new Set([0x0d, RANGE]), demo: true }, 1000);
  r.tick(new Map([[RANGE, { value: 3, at: 1500 }]]), null, 1500);
  await r.flush(2000);
  const play = new Playback({ start: 1000, supported: [0x0d, RANGE], rows: saved });
  assert.equal(play.value(RANGE, 600), 3);
  assert.equal(play.value(RANGE, 7000), null);
  assert.equal(new Playback({ start: 0, supported: [0x0d], rows: [[0, 0x0d, 5]] }).value(RANGE, 100), null);
});

test('実車の値から、ブレーキとライトを読み取る。12V電圧の上昇とは区別する', async () => {
  const abs = (brake, volts) => `0000FFFFFFFC7A7E000000000F00FF0${brake}FF00FF00${volts}000000000F0030300F000F00FF01000000070000020000000080F8000000FD00`;
  const meter = (light) => `FFFFFFFFFFFF000090103800000020000000A5${light}0000000000000000000000008000000000000000800000000000000000000000`;
  let reply;
  const t = { write: async (c) => t.onData(`${c.startsWith('AT') ? 'OK' : reply}\r\r>`) };
  const obd = new Obd(new ElmSession(t));
  for (const [b, volts] of [[0, '7F777F7F'], [1, '7D757D7D'], [0, '91899191']]) {
    reply = frames(abs(b, volts));
    assert.deepEqual(await obd.readBody(), { range: 0, brake: b });
  }
  for (const [hex, on] of [['00', 0], ['04', 1]]) {
    reply = frames(meter(hex), '7020', '60');
    assert.equal(await obd.readLight(), on);
  }
  reply = 'NO DATA';
  assert.equal(await obd.readBody(), null);
  assert.equal(await obd.readLight(), null);
});

test('車のアイコンを出している間だけ、ブレーキを短い間隔で、ライトも読む', async (c) => {
  const { t, obd } = await demo();
  assert.ok(obd.supported.has(BRAKE) && obd.supported.has(LIGHT));
  c.mock.timers.enable({ apis: ['Date'], now: 6e12 });
  t.range = 'R'; t.lamp = 'light';
  const poller = new Poller(obd, [...PIDS_USED, RANGE]);
  let body = 0, light = 0;
  const [readBody, readLight] = [obd.readBody.bind(obd), obd.readLight.bind(obd)];
  obd.readBody = () => { body++; return readBody(); };
  obd.readLight = () => { light++; return readLight(); };
  const run = async () => { body = light = 0; for (let i = 0; i < 40; i++) { c.mock.timers.tick(250); await poller.cycle(); } return [body, light]; };
  assert.equal((await run())[1], 0);
  poller.lamps = true;
  const [b, l] = await run();
  assert.ok(b >= 11 && b <= 14, `${b}`);
  assert.equal(l, 2);
  const lamps = () => lampsFrom((pid) => poller.get(pid));
  assert.deepEqual(lamps(), { brake: false, tail: true, head: true, back: true });
  t.range = 'D'; t.lamp = 'brake';
  await run();
  assert.deepEqual(lamps(), { brake: true, tail: false, head: false, back: false });
  assert.deepEqual(lampsFrom(() => null), { brake: false, tail: false, head: false, back: false }); // 読めないときは消灯
});

test('総走行距離を読み取る。値が入っていないときや短い応答では null', async () => {
  let reply;
  const t = { write: async (c) => t.onData(`${c.startsWith('AT') ? 'OK' : reply}\r\r>`) };
  const obd = new Obd(new ElmSession(t));
  const meter = (km) => frames(`EC0000000000${km}${'00'.repeat(44)}`, '7022', '60');
  for (const [hex, km] of [['003039', 12345], ['01E240', 123456], ['000000', null], ['FFFFFF', null]]) {
    reply = meter(hex);
    assert.equal(await obd.readOdo(), km);
  }
  reply = frames('EC000000000000', '7022', '60');
  assert.equal(await obd.readOdo(), null);
});

test('総走行距離は約20秒ごとに読み、途切れても数分は出しておく', async (c) => {
  const { obd } = await demo();
  assert.ok(obd.supported.has(ODO));
  c.mock.timers.enable({ apis: ['Date'], now: 7e12 });
  const poller = new Poller(obd, [...PIDS_USED, RANGE, ODO]);
  let reads = 0;
  obd.readOdo = async () => { reads++; return 12345; };
  for (let i = 0; i < 240; i++) { c.mock.timers.tick(250); await poller.cycle(); }
  assert.equal(reads, 3);
  assert.ok(poller.get(RANGE) != null);
  c.mock.timers.tick(100000);
  assert.equal(METRICS.odometer.value((p) => poller.get(p), obd.supported), 12345);
  c.mock.timers.tick(100000);
  assert.equal(poller.get(ODO), null);
});

test('航続可能距離を、実車の応答から読み取る', async () => {
  let reply;
  const t = { write: async (c) => t.onData(`${c.startsWith('AT') ? 'OK' : reply}\r\r>`) };
  const obd = new Obd(new ElmSession(t));
  for (const [hex, km] of [['00A2008B009E0100', 256], ['009A008C018B0261', 609], ['009A008C00000000', 0], ['FFFFFFFFFFFFFFFF', null]]) {
    reply = frames(`3FC0000000000000${hex}${'00'.repeat(37)}`, '702A', '60');
    assert.equal(await obd.readReach(), km);
  }
  reply = frames('3FC0000000000000', '702A', '60');
  assert.equal(await obd.readReach(), null);
});

test('航続可能距離と総走行距離は、どちらも約20秒ごとに読む', async (c) => {
  const { obd } = await demo();
  assert.ok(obd.supported.has(REACH));
  c.mock.timers.enable({ apis: ['Date'], now: 7e12 });
  const poller = new Poller(obd, [...PIDS_USED, RANGE, ODO, REACH]);
  const reads = { odo: 0, reach: 0 };
  obd.readOdo = async () => { reads.odo++; return 12345; };
  obd.readReach = async () => { reads.reach++; return 559; };
  for (let i = 0; i < 240; i++) { c.mock.timers.tick(250); await poller.cycle(); }
  assert.deepEqual(reads, { odo: 3, reach: 3 });
  assert.equal(METRICS.reach.value((p) => poller.get(p), obd.supported), 559);
  assert.ok(poller.get(RANGE) != null);
});
