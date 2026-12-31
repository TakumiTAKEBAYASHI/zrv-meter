// 表示に必要な項目だけを繰り返し読む。変化の速い項目は毎回、遅い項目は順番に
import { BRAKE, LIGHT, ODO, PIDS, RANGE, REACH, TRIP } from './pids.js';

const FAST = new Set([0x0c, 0x0d, 0x9a, 0x62, 0x5e, 0x10, 0x66, 0x34, 0x43, 0x49]);
const FAST_TTL = 3000;
const SLOW_TTL = 20000;
const RANGE_TTL = 6000;
const ODO_TTL = 180000; // 総走行距離と航続可能距離は変わるのが遅いので、少し読めなくても出しておく
export const ttl = (pid) => (pid === ODO || pid === REACH ? ODO_TTL : pid === RANGE || pid === BRAKE ? RANGE_TTL : FAST.has(pid) ? FAST_TTL : SLOW_TTL);
// シフトレンジは問い合わせ先の切り替えに時間がかかるので、間隔をあけて読む。操作の多い低速では短く
const RANGE_MS = 1000, RANGE_MOVING_MS = 2500, RANGE_SLOW_KMH = 10;
// 車のアイコンを出している間は、ブレーキランプのために短い間隔で読む。ライトは変化が少ないので長く
const LAMP_MS = 700, LIGHT_MS = 5000, ODO_MS = 20000;
// 燃料はタンクの中で揺れて値が上下するので、直近の中央値を表示に使う（記録には元の値を残す）
export const STEADY_MS = new Map([[0x2f, 300000]]);
export function median(numbers) {
  const s = [...numbers].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Poller {
  // trip: 今回の走行の燃費を数えるもの（js/trip.js）。なくてもよい
  constructor(obd, pids, trip = null) {
    this.trip = trip;
    this.obd = obd;
    const usable = [...new Set(pids)].filter((p) => obd.supported.has(p) && PIDS[p]);
    this.fast = usable.filter((p) => FAST.has(p));
    this.slow = usable.filter((p) => !FAST.has(p));
    this.values = new Map();
    this.history = new Map(); // STEADY_MS の項目だけ。PID → [時刻, 値] の列
    this.range = obd.supported.has(RANGE) && pids.includes(RANGE);
    this.far = [[ODO, () => obd.readOdo()], [REACH, () => obd.readReach()]] // ゆっくり変わる距離
      .filter(([pid]) => obd.supported.has(pid) && pids.includes(pid)).map(([pid, read]) => ({ pid, read, at: -Infinity }));
    this.rangeAt = this.lightAt = -Infinity;
    this.lamps = false; // 車のアイコンを表示中か
    this.groups = obd.routes.map((r) => ({
      fast: this.fast.filter((p) => r.pids.includes(p)),
      slow: this.slow.filter((p) => r.pids.includes(p)),
      turn: 0,
    }));
    this.rate = 0;
    this.misses = 0;
  }

  get(pid, now = Date.now()) {
    if (pid === TRIP) return this.trip?.result ?? null;
    const s = this.values.get(pid);
    if (!s || now - s.at >= ttl(pid)) return null;
    return STEADY_MS.has(pid) ? median(this.history.get(pid).map((h) => h[1])) : s.value;
  }

  #store(pid, value, at) {
    this.values.set(pid, { value, at });
    if (!STEADY_MS.has(pid)) return;
    const list = (this.history.get(pid) ?? []).filter((h) => at - h[0] < STEADY_MS.get(pid));
    this.history.set(pid, [...list, [at, value]]);
  }

  async cycle() {
    const max = this.obd.batch ? this.obd.maxBatch : 1;
    const ask = [];
    for (const g of this.groups) {
      // 1回の問い合わせの空きに、遅い項目を順番に入れる
      const used = g.fast.length % max;
      const room = Math.min(g.slow.length, g.fast.length && !used ? 1 : max - used);
      ask.push(...g.fast);
      for (let i = 0; i < room; i++) ask.push(g.slow[g.turn++ % g.slow.length]);
    }
    const began = Date.now();
    const got = await this.obd.read(ask);
    const at = Date.now();
    for (const [pid, bytes] of got) this.#store(pid, PIDS[pid].decode(bytes), at);
    if (got.has(0x0d)) this.trip?.tick((pid) => this.get(pid, at), this.obd.supported, at);
    this.misses = got.size ? 0 : this.misses + 1;
    if (got.size) await this.#readRange(at);
    const hz = 1000 / Math.max(1, Date.now() - began);
    this.rate = this.rate ? this.rate * 0.8 + hz * 0.2 : hz;
  }

  async #readRange(now) {
    const moving = (this.get(0x0d, now) ?? 0) > RANGE_SLOW_KMH;
    if (!this.range) return;
    if (this.lamps && this.obd.supported.has(LIGHT) && now - this.lightAt >= LIGHT_MS) {
      this.lightAt = now;
      const light = await this.obd.readLight();
      if (light != null) this.#store(LIGHT, light, Date.now());
      return; // 1周に両方は読まず、速度などを待たせない
    }
    const due = this.far.find((f) => now - f.at >= ODO_MS);
    if (due) {
      due.at = now;
      const km = await due.read();
      if (km != null) this.#store(due.pid, km, Date.now());
      return;
    }
    if (now - this.rangeAt < (this.lamps ? LAMP_MS : moving ? RANGE_MOVING_MS : RANGE_MS)) return;
    this.rangeAt = now;
    const body = await this.obd.readBody();
    if (!body) return;
    this.#store(RANGE, body.range, Date.now());
    this.#store(BRAKE, body.brake, Date.now());
  }

  // 通信が途切れたら例外を投げて終わる
  async run() {
    this.running = true;
    let errors = 0;
    while (this.running) {
      if (!this.fast.length && !this.slow.length) throw new Error('表示できる項目に車が対応していません');
      try { await this.cycle(); errors = 0; } catch (e) { if (++errors >= 3) throw e; }
      if (this.misses >= 5) await sleep(1500); // 車の電源OFF中は問い合わせを減らす
    }
  }

  stop() { this.running = false; }
}
