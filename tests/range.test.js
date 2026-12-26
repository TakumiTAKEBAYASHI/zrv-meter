import test from 'node:test';
import assert from 'node:assert/strict';
import { ElmSession, Obd } from '../js/elm.js';
import { DemoTransport } from '../js/demo.js';
import { METRICS } from '../js/metrics.js';
import { RANGE } from '../js/pids.js';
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
const frames = (hex) => {
  const b = `62 4004 ${hex}`.replace(/ /g, '');
  const len = b.length / 2;
  const out = [`18DAF1281${len.toString(16).padStart(3, '0')}${b.slice(0, 12)}`];
  for (let i = 12, n = 1; i < b.length; i += 14, n++) out.push(`18DAF1282${(n & 15).toString(16)}${b.slice(i, i + 14).padEnd(14, '5')}`);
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
  const read = obd.read.bind(obd), readRange = obd.readRange.bind(obd);
  obd.read = async (p) => { const got = await read(p); got.set(0x0d, [speed]); return got; };
  obd.readRange = () => { reads++; return readRange(); };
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
  obd.readRange = () => assert.fail();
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
