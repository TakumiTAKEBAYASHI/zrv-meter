import test from 'node:test';
import assert from 'node:assert/strict';
import { Poller } from '../js/poller.js';
import { Playback } from '../js/playback.js';

const FUEL = 0x2f;
// 1秒ごとの生の値。60%のまわりで大きく揺れる
const slosh = (s) => Math.round(((60 + 6 * Math.sin(s * 0.9) + 4 * Math.sin(s * 0.23)) * 255) / 100);

// 時計を進めながら、本物の読み取り処理を通す
async function drive(t, raw, seconds) {
  t.mock.timers.enable({ apis: ['Date'], now: 1000000 });
  let s = 0;
  const obd = { supported: new Set([FUEL]), routes: [{ pids: [FUEL] }], batch: true, maxBatch: 6, read: async () => new Map([[FUEL, [raw(s)]]]) };
  const poller = new Poller(obd, [FUEL]);
  const shown = [], actual = [];
  for (; s < seconds; s++) {
    await poller.cycle();
    shown.push(poller.get(FUEL));
    actual.push(poller.values.get(FUEL).value);
    t.mock.timers.tick(1000);
  }
  return { poller, shown, actual };
}
const spread = (a) => Math.max(...a) - Math.min(...a);

test('燃料の揺れは表示に出ない。元の値はそのまま残る', async (t) => {
  const { shown, actual } = await drive(t, slosh, 400);
  assert.ok(spread(actual.slice(120)) > 15);
  assert.ok(spread(shown.slice(120)) < 2.5, `${spread(shown.slice(120))}`);
  assert.ok(shown.slice(120).every((v) => Math.abs(v - 60) < 2));
});

test('接続直後から値が出て、給油すれば2分以内に追いつく', async (t) => {
  const { shown } = await drive(t, (s) => (s < 200 ? 51 : 255), 330);
  assert.equal(shown[0], 20);
  assert.equal(shown[199], 20);
  assert.equal(shown[320], 100);
});

test('受信が途切れたら、古い燃料の値は出さない', async (t) => {
  const { poller } = await drive(t, slosh, 30);
  assert.equal(poller.get(FUEL, Date.now() + 21000), null);
});

test('記録の再生でも、燃料の揺れをならす', () => {
  const rows = Array.from({ length: 400 }, (_, s) => [s * 1000, FUEL, (slosh(s) * 100) / 255]);
  const play = new Playback({ start: 0, supported: [FUEL], rows });
  const shown = Array.from({ length: 280 }, (_, i) => play.value(FUEL, (120 + i) * 1000 - 1));
  assert.ok(spread(shown) < 2.5, `${spread(shown)}`);
  assert.equal(play.value(FUEL, 399000 + 21000), null);
});
