import test from 'node:test';
import assert from 'node:assert/strict';
import { RouteGuide, fetchRoute, minutesText, nearest, track } from '../js/route.js';

const DEG = 1 / 111320; // 約1m（緯度）
const north = Array.from({ length: 101 }, (_, i) => [139, 35 + i * 100 * DEG]); // 北へ10km
const at = (m, off = 0) => ({ lat: 35 + m * DEG, lon: 139 + (off * DEG) / Math.cos((35 * Math.PI) / 180) });
const segments = [{ steps: [{ type: 11, name: '-', way_points: [0, 60] }, { type: 1, name: '国道4号', way_points: [60, 100] }, { type: 10, name: '-', way_points: [100, 100] }] }];
const reply = (points = north, summary = { distance: 10000, duration: 1200 }) => ({ ok: true, json: async () => ({ features: [{ geometry: { coordinates: points }, properties: { summary, segments } }] }) });
const tick = () => new Promise((r) => setImmediate(r));
async function mock(answer, run) {
  const calls = [], old = globalThis.fetch;
  globalThis.fetch = async (url, o) => { calls.push({ url, ...o, body: JSON.parse(o.body) }); return answer(calls.length); };
  try { await run(calls); } finally { globalThis.fetch = old; }
}

test('道の上の位置と、外れた距離', () => {
  const r = track(north);
  assert.ok(Math.abs(r.meters - 10000) < 1);
  const hit = nearest(r, at(2550, 20), 20);
  assert.ok(Math.abs(hit.off - 20) < 0.5 && Math.abs(hit.gone - 2550) < 1);
  // 同じ道を戻るルートでは、前回の場所に近いほうを選ぶ
  const back = track([...north, ...north.slice(0, -1).reverse()]);
  assert.ok(nearest(back, at(3000), 25).gone < 3100);
  assert.ok(nearest(back, at(3000), 160).gone > 16000);
});

test('尋ねる内容と、失敗の理由', async () => {
  await mock(() => reply(), async (calls) => {
    const r = await fetchRoute(at(0), at(10000), 'KEY', { avoidTolls: true });
    assert.equal(r.seconds, 1200);
    assert.equal(calls[0].headers.Authorization, 'KEY');
    assert.ok(!calls[0].url.includes('KEY'));
    assert.deepEqual(calls[0].body.options, { avoid_features: ['tollways'] });
    assert.deepEqual(calls[0].body.coordinates[0], [139, 35]);
  });
  await mock(() => ({ ok: false, status: 403 }), () => assert.rejects(fetchRoute(at(0), at(1), 'x'), /キーが正しくありません/));
  await mock(() => { throw new TypeError(); }, () => assert.rejects(fetchRoute(at(0), at(1), 'x'), /つながりません/));
});

test('残りの距離と時間を出し、外れ続けたら引き直す。間隔はあける', async () => {
  await mock(() => reply(), async (calls) => {
    const lines = [], g = new RouteGuide((p) => lines.push(p?.length ?? null));
    g.key = 'KEY';
    g.set(at(10000));
    assert.equal(g.update(at(0), 0), null);
    await tick(); await tick();
    const half = g.update(at(5000), 1000);
    assert.ok(Math.abs(half.m - 5000) < 5 && Math.abs(half.s - 600) < 1 && !half.off);
    assert.deepEqual([Math.round(half.next.m), half.next.text, half.next.name], [1000, '右折', '国道4号']);
    assert.equal(g.update(at(5000, 200), 1500).next, null); // 外れている間は、曲がり角を案内しない
    g.update(at(5000), 1600);
    for (let t = 2000; t < 28000; t += 1000) assert.ok(g.update(at(5000, 200), t).off); // 30秒たつまでは尋ねない
    assert.equal(calls.length, 1);
    for (let t = 28000; t < 40000; t += 1000) g.update(at(5000, 200), t);
    assert.equal(calls.length, 2);
    await tick(); await tick();
    for (let t = 80000; t < 100000; t += 1000) g.update({ ...at(5000, 200), lost: true }, t); // トンネルなどの推定中は引き直さない
    for (let t = 80000; t < 100000; t += 1000) g.update(at(5000, 200), t, false); // デモ
    assert.equal(calls.length, 2);
    assert.deepEqual(lines, [null, null, 101, 101]);
  });
});

test('キーの間違いでは尋ね直さず、通信の失敗では時間をあけて尋ね直す', async () => {
  for (const [status, count] of [[403, 1], [500, 3]]) {
    await mock(() => ({ ok: false, status }), async (calls) => {
      const g = new RouteGuide(() => {});
      g.key = 'KEY'; g.set(at(10000));
      for (let t = 0; t < 150000; t += 1000) { g.update(at(0), t); await tick(); }
      assert.equal(calls.length, count);
      assert.ok(g.problem);
    });
  }
});

test('目的地を変えたら、前の結果は使わない。キーがなければ尋ねない', async () => {
  let open;
  await mock(() => new Promise((r) => { open = () => r(reply()); }), async (calls) => {
    const g = new RouteGuide(() => {});
    g.set(at(10000));
    g.update(at(0), 0);
    assert.equal(calls.length, 0);
    g.key = 'KEY';
    g.update(at(0), 0);
    g.set(null);
    open(); await tick(); await tick();
    assert.equal(g.route, null);
  });
  assert.deepEqual([20, 1500, 7260].map(minutesText), ['1分', '25分', '2時間1分']);
});
