// 表示に必要な項目だけを繰り返し読む。変化の速い項目は毎回、遅い項目は順番に
import { PIDS } from './pids.js';

const FAST = new Set([0x0c, 0x0d, 0x9a, 0x62, 0x5e, 0x10, 0x34, 0x43, 0x49]);
const FAST_TTL = 3000;
const SLOW_TTL = 20000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class Poller {
  constructor(obd, pids) {
    this.obd = obd;
    const usable = [...new Set(pids)].filter((p) => obd.supported.has(p) && PIDS[p]);
    this.fast = usable.filter((p) => FAST.has(p));
    this.slow = usable.filter((p) => !FAST.has(p));
    this.values = new Map();
    this.turn = 0;
    this.rate = 0;
    this.misses = 0;
  }

  get(pid, now = Date.now()) {
    const s = this.values.get(pid);
    return s && now - s.at < (FAST.has(pid) ? FAST_TTL : SLOW_TTL) ? s.value : null;
  }

  async cycle() {
    const room = this.obd.batch ? Math.max(1, 6 - (this.fast.length % 6 || 6)) : 1;
    const extra = [];
    for (let i = 0; i < Math.min(room, this.slow.length); i++) extra.push(this.slow[this.turn++ % this.slow.length]);
    const began = Date.now();
    const got = await this.obd.read([...this.fast, ...extra]);
    const at = Date.now();
    for (const [pid, bytes] of got) this.values.set(pid, { value: PIDS[pid].decode(bytes), at });
    this.misses = got.size ? 0 : this.misses + 1;
    const hz = 1000 / Math.max(1, at - began);
    this.rate = this.rate ? this.rate * 0.8 + hz * 0.2 : hz;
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
