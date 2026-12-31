// 今回の走行の、システム燃費・エンジンだけの燃費・EV比率。
// この車は燃料の流量を直接は返さないので、吸入空気量と空燃比から使った燃料を求める（推定）
const G_PER_L = 745, AFR = 14.7; // ガソリンの重さと、理論空燃比
const GAP_MS = 3000; // 受信がこれより空いたら、その間は距離も燃料も数えない
const NEW_MS = 30 * 60000; // これより長く空いたら、次の走行とみなして0から数える
const SAVE_MS = 5000;
const KEY = 'zrv-trip';
const MIN_KM = 0.1, MAX_KM_L = 99.9;

// 燃料の量を求めるのに使う項目。使えるものがなければ空
export function fuelPids(supported) {
  if (supported.has(0x5e)) return [0x5e];
  const air = [0x66, 0x10].find((p) => supported.has(p));
  return air ? [air, ...(supported.has(0x34) ? [0x34] : [])] : [];
}

// 使っている燃料（L/秒）。分からなければ null
export function fuelFlow(v, supported) {
  const pids = fuelPids(supported);
  if (!pids.length || pids.some((p) => v(p) == null)) return null;
  if (pids[0] === 0x5e) return v(0x5e) / 3600;
  const lambda = pids.length > 1 ? v(0x34) : 1;
  return lambda > 1.3 ? 0 : v(pids[0]) / (AFR * Math.max(0.7, lambda)) / G_PER_L; // 1.3 より上は、燃料カット中
}

const zero = () => ({ km: 0, engineKm: 0, liters: 0, at: null });

export class Trip {
  // store: 続きから数えるための保存先（localStorage）。なければ保存しない
  constructor(store = null, now = Date.now()) {
    this.store = store;
    this.sum = zero();
    this.last = null;
    this.savedAt = now;
    try {
      const s = JSON.parse(store?.getItem(KEY) ?? 'null');
      if (s && ['km', 'engineKm', 'liters', 'at'].every((k) => Number.isFinite(s[k]) && s[k] >= 0) && now - s.at < NEW_MS) this.sum = s;
    } catch { /* 0から数える */ }
  }

  // 値が届くたびに呼ぶ。v: 番号 → 今の値か null
  tick(v, supported, at) {
    const kmh = v(0x0d), rpm = v(0x0c);
    if (kmh == null || rpm == null) return;
    if (this.sum.at != null && at - this.sum.at >= NEW_MS) this.sum = zero();
    const measurable = fuelPids(supported).length > 0, flow = rpm > 0 && measurable ? fuelFlow(v, supported) : 0;
    const now = { at, kmh, rpm, flow }, was = this.last;
    this.last = now;
    this.sum.at = at;
    if (!was || at <= was.at || at - was.at > GAP_MS || was.flow == null) return;
    const s = (at - was.at) / 1000, km = ((was.kmh + kmh) / 2) * (s / 3600);
    this.sum.km += km;
    if (was.rpm > 0) {
      this.sum.engineKm += km;
      this.sum.liters += was.flow * s;
    }
    if (at - this.savedAt >= SAVE_MS) this.save(at);
  }

  save(now = Date.now()) {
    this.savedAt = now;
    try { this.store?.setItem(KEY, JSON.stringify(this.sum)); } catch { /* 開いている間だけ数える */ }
  }

  // { system: km/L, engine: km/L, ev: % }。走り始めで決まらないものは null
  get result() {
    const { km, engineKm, liters } = this.sum;
    const per = (d) => (d < MIN_KM ? null : Math.min(MAX_KM_L, d / liters)); // 燃料をまだ使っていなければ上限の値
    return { system: per(km), engine: per(engineKm), ev: km < MIN_KM ? null : (1 - engineKm / km) * 100 };
  }
}
