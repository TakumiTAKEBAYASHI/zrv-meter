import test from 'node:test';
import assert from 'node:assert/strict';
import { ElmSession, Obd, parseMessages, splitPids } from '../js/elm.js';
import { DemoTransport } from '../js/demo.js';
import { Poller } from '../js/poller.js';
import { PIDS } from '../js/pids.js';
import { METRICS, enginePowerMethod, toDisplay } from '../js/metrics.js';

const WANT = [0x0c, 0x0d, 0x66, 0x34, 0x9a, 0x5b, 0x05, 0x2f];
const car = () => ({ speed: 60, rpm: 3000, torque: 50, kw: -20, soc: 50, coolant: 80 });
async function setup(options) {
  let full = 0;
  const log = (t) => { if (t.includes('BUFFER FULL')) full++; };
  const obd = new Obd(new ElmSession(new DemoTransport({ latency: 1, car, ...options }), log));
  await obd.init();
  await obd.optimize(WANT);
  const poller = new Poller(obd, WANT);
  for (let i = 0; i < 5; i++) await poller.cycle();
  return { obd, poller, v: (p) => poller.get(p), overflow: () => full };
}

test('単一フレーム（29bit / 11bit）', () => {
  assert.deepEqual(parseMessages(['18DAF10104410C2EE0555555']), [{ ecu: '18DAF101', bytes: [0x41, 0x0c, 0x2e, 0xe0] }]);
  assert.deepEqual(parseMessages(['7E8 03 41 0D 3C']), [{ ecu: '7E8', bytes: [0x41, 0x0d, 0x3c] }]);
});

test('2つのECUの複数フレームが混ざっても組み立てる。負の電流も正しい', () => {
  const m = parseMessages([
    '18DAF1011008419A07003F00', '18DAF10E03410D3C55555555', '18DAF10121FF385555555555', 'NO DATA', 'SEARCHING...',
  ]);
  const hv = PIDS[0x9a].decode(splitPids(m.find((x) => x.ecu === '18DAF101').bytes).get(0x9a));
  assert.deepEqual(hv, { volts: 252, amps: -20 });
});

test('フレームが欠けた応答は使わない', () => {
  assert.deepEqual(parseMessages(['18DAF1011014410C0000', '18DAF1012200000000000000']), []);
});

test('9Aの対応ビットがなければ値なし', () => {
  assert.deepEqual(PIDS[0x9a].decode([0, 0, 0x3f, 0, 0, 1]), { volts: null, amps: null });
});

for (const [name, options, batch] of [
  ['ZR-V（6つのECU）', {}, true],
  ['個別の問い合わせに答えない車', { physical: false }, true],
  ['29bit・まとめ読み非対応ユニット', { batch: false }, false],
  ['11bit', { bits: 11 }, true],
]) {
  test(`接続から表示値まで: ${name}`, async () => {
    const { obd, v, overflow } = await setup(options);
    assert.equal(obd.batch, batch);
    assert.deepEqual(obd.routes.map((r) => r.header), options.bits === 11 ? ['7E0'] : options.physical === false ? ['DB33F1'] : ['DA10F1', 'DA01F1']);
    assert.equal(overflow(), 0);
    assert.equal(METRICS.speed.value(v), 60);
    assert.equal(METRICS.rpm.value(v), 3000);
    assert.ok(Math.abs(METRICS.enginePower.value(v, obd.supported) - 28.6) < 0.1); // 91N·m×3000rpm
    assert.ok(Math.abs(METRICS.hybridPower.value(v) + 20) < 0.1);
    assert.ok(Math.abs(METRICS.soc.value(v) - 50) < 0.5);
    assert.equal(METRICS.coolant.value(v), 80);
  });
}

test('非対応の項目は 0 ではなく -- になる', async () => {
  const { obd, v } = await setup({ omit: [0x66, 0x43, 0x9a] });
  assert.equal(enginePowerMethod(obd.supported), null);
  assert.equal(METRICS.enginePower.value(v, obd.supported), null);
  assert.equal(toDisplay(METRICS.hybridPower, METRICS.hybridPower.value(v)).text, '--');
});

test('空気量からの推定。燃料カット中は 0', async () => {
  const opts = (lambda) => ({ omit: [0x66], extra: [0x10], car: () => ({ ...car(), maf: 20, lambda }) });
  const run = async (lambda) => {
    const obd = new Obd(new ElmSession(new DemoTransport({ latency: 1, ...opts(lambda) })));
    await obd.init();
    const pids = METRICS.enginePower.pids(obd.supported);
    await obd.optimize(pids);
    const poller = new Poller(obd, pids);
    await poller.cycle();
    assert.equal(enginePowerMethod(obd.supported).id, '空気量');
    return METRICS.enginePower.value((p) => poller.get(p), obd.supported);
  };
  const [normal, cut] = await Promise.all([run(1), run(2)]);
  assert.ok(Math.abs(normal - 21.3) < 0.1);
  assert.equal(cut, 0);
});

test('ZR-Vの実測値: 263.16V・3.1A → 1.1馬力', () => {
  const hv = PIDS[0x9a].decode([7, 0, 0x41, 0xca, 0x00, 0x1f]);
  assert.deepEqual(hv, { volts: 263.15625, amps: 3.1 });
  const d = toDisplay({ ...METRICS.hybridPower, digits: 1 }, METRICS.hybridPower.value(() => hv));
  assert.deepEqual(d, { text: '1.1', unit: 'PS' });
});

test('トルクを返す車ではトルクから計算する', async () => {
  const obd = new Obd(new ElmSession(new DemoTransport({ latency: 1, extra: [0x62, 0x63] })));
  await obd.init();
  assert.equal(enginePowerMethod(obd.supported).id, 'トルク');
});

test('診断で他のECUの項目を読んだ後も、通常の読み取りに戻れる', async () => {
  const { obd, poller } = await setup();
  assert.ok(await obd.readRaw(0x49)); // ECU 07 だけが持つ項目
  poller.values.clear();
  await poller.cycle();
  assert.equal(poller.get(0x0d), 60);
  assert.ok(poller.get(0x9a));
});

test('実車ログ: バッファあふれで途切れた応答から誤った値を作らない', () => {
  const m = parseMessages(['18DAF110100E410D000C1770', '18DAF101100F410D000C1774', '18DAF1102143003B347F367F',
    '18DAF11022FE555555555555', '18DAF101219A070043B1FF88', '18DAF10122054D5555555555', '18DAF10', 'BUFFER FULL']);
  assert.equal(m.length, 2);
  const got = splitPids(m.find((x) => x.ecu === '18DAF101').bytes);
  assert.equal(PIDS[0x05].decode(got.get(0x05)), 37);
  assert.deepEqual(PIDS[0x9a].decode(got.get(0x9a)), { volts: 270.765625, amps: -12 });
});

test('古い値は表示しない', async () => {
  const { poller } = await setup();
  assert.equal(poller.get(0x0d, Date.now() + 4000), null);
});

test('読み取り以外のコマンドは送らない', async () => {
  const sent = [];
  const elm = new ElmSession({ write: async (t) => sent.push(t) });
  for (const c of ['04', '2F1234', '22F190', '3E00', 'ATMA', '0902', '010C\r04']) await assert.rejects(elm.command(c));
  assert.deepEqual(sent, []);
});

test('応答なしの後も次のコマンドが使える', async () => {
  let n = 0;
  const t = { write: async () => { if (n++) setTimeout(() => t.onData('OK\r>'), 1); } };
  const elm = new ElmSession(t);
  await assert.rejects(elm.command('ATE0', 20));
  assert.deepEqual(await elm.command('ATE0', 500), ['OK']);
});

test('実車ログ: 再接続で古い応答が溜まっていても、初期設定が正しく届く', async () => {
  // リセット中のユニットは届いた命令を捨てる。設定が届かなければ、空白とエコーが付いたままになる
  class Stale extends DemoTransport {
    settings = new Set();
    async write(text) {
      const cmd = text.trim();
      if (this.resetting) return;
      if (cmd === 'ATZ') {
        this.settings.clear();
        this.resetting = true;
        if (!this.sent) {
          this.sent = true;
          ['OK\r\r>', 'A070041E9\r18DAF10121000E0552555555\r\r>', 'AF101100A419A070041ED\r\r>', '101015410D000C0000\r\r>']
            .forEach((old, i) => setTimeout(() => this.onData(old), 2 + i * 8));
        }
        setTimeout(() => { this.resetting = false; this.onData('\r\rELM327 v1.5\r\r>'); }, 80);
        return;
      }
      this.settings.add(cmd);
      return super.write(text);
    }
  }
  const t = new Stale({ latency: 1 });
  const obd = new Obd(new ElmSession(t));
  await obd.init();
  for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATAT1', 'ATSP7']) assert.ok(t.settings.has(c), c);
  assert.equal(obd.byEcu.size, 6);
});

test('リセットの命令が読み飛ばされても、もう一度送って始められる', async () => {
  class Busy extends DemoTransport {
    async write(text) {
      if (text === 'ATZ\r' && !this.stopped) { this.stopped = true; setTimeout(() => this.onData('STOPPED\r\r>'), 1); return; }
      return super.write(text);
    }
  }
  const elm = new ElmSession(new Busy({ latency: 1 }));
  assert.deepEqual(await elm.reset(60), ['ELM327 v1.5']);
  assert.deepEqual(await elm.set('ATS0'), ['OK']);
});
