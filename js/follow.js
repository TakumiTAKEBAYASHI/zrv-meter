// 走行中の現在地と進行方向を推定する。GPS（約1秒ごと）の間とトンネルの中は、車速とiPhoneの回転センサーで進める。
// 記録の再生に使う track.js と違い、先の測位は使えないので、届いた分だけで少しずつ合わせる
import { turnAxis } from './track.js';

const M = 111320, RAD = Math.PI / 180;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const LOST_MS = 5000; // これより長く測位がなければ「推定中」
const DEAD_MS = 120000; // これより長く測位がなければ、進めるのをやめる
const KEEP_MS = 300000, AXIS_MS = 10000;
const GOOD_M = 50; // これより誤差の大きい測位は、最初の1回以外は使わない

export class Follower {
  constructor() { this.reset(); }

  reset() {
    this.at = null; // { e, n }。最初の測位からの距離（m）
    this.heading = null; // rad、北が0、右回りが正
    this.fixAt = -Infinity;
    this.base = null;
    this.fixes = [];
    this.turns = [];
    this.stops = []; // [時刻, 車速]
    this.axis = null;
    this.axisAt = 0;
    this.t = null;
    this.v = 0;
    this.pull = { e: 0, n: 0 }; // まだ反映していない位置のずれ。急に動かさず、なめらかに寄せる
  }

  // coords: Geolocation の coords。age: 測ってから届くまでの時間（ms）
  fix(coords, t, age = 0) {
    const { latitude, longitude, accuracy = 10 } = coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return;
    if (accuracy > GOOD_M && this.at) return;
    this.base ??= { lat: latitude, lon: longitude, east: M * Math.cos(latitude * RAD) };
    const p = { t, e: (longitude - this.base.lon) * this.base.east, n: (latitude - this.base.lat) * M, acc: accuracy };
    const late = age > 0 && age < 3000 ? (this.v * age) / 1000 : 0;
    if (late && this.heading != null) { p.e += late * Math.sin(this.heading); p.n += late * Math.cos(this.heading); }
    const gap = t - this.fixAt;
    this.fixAt = t;
    this.gpsSpeed = coords.speed >= 0 && coords.speed != null ? coords.speed : null;
    this.fixes.push(p);
    while (this.fixes[0].t < t - KEEP_MS) this.fixes.shift();
    this.#course(coords, p);
    if (!this.at) { this.at = { e: p.e, n: p.n }; return; }
    const de = p.e - this.at.e, dn = p.n - this.at.n, off = Math.hypot(de, dn);
    if (this.stopped && off < Math.max(30, accuracy * 2)) return; // 停車中の測位のふらつきでは動かさない
    if (off > Math.max(150, accuracy * 4)) { this.at = { e: p.e, n: p.n }; this.pull = { e: 0, n: 0 }; return; }
    const k = gap > LOST_MS ? 0.9 : accuracy <= 10 ? 0.5 : accuracy <= 20 ? 0.3 : 0.12;
    this.pull = { e: de * k, n: dn * k };
  }

  // 測位から分かる進行方向に寄せる
  #course(coords, p) {
    let h = null;
    if (coords.heading >= 0 && coords.heading != null && coords.speed > 2) h = coords.heading * RAD;
    else {
      const a = this.fixes.findLast((f) => p.t - f.t < 6000 && Math.hypot(p.e - f.e, p.n - f.n) > Math.max(10, p.acc));
      if (a) h = Math.atan2(p.e - a.e, p.n - a.n);
    }
    if (h == null || this.stopped) return;
    if (this.heading == null) this.heading = h;
    // 回転センサーが使えるときは、向きはセンサーを主にして、ゆっくり合わせる
    else this.heading = wrap(this.heading + wrap(h - this.heading) * (p.acc > 20 ? 0.1 : this.axis ? 0.25 : 0.6));
  }

  // rate: GSensor.takeTurn() の値（度/秒、2通り）
  turn(rate, t) {
    if (!rate) return;
    this.turns.push([t, 'y', rate[0], rate[1]]);
    while (this.turns[0][0] < t - KEEP_MS) this.turns.shift();
    if (t - this.axisAt < AXIS_MS) return;
    this.axisAt = t;
    const { stops } = this;
    let i = 0;
    const speed = (at) => { while (i > 0 && stops[i][0] > at) i--; while (i + 1 < stops.length && stops[i + 1][0] <= at) i++; return stops[i]?.[1]; };
    this.axis = this.turns.length < 50 ? null : turnAxis(this.turns, this.fixes, speed) ?? this.axis;
  }

  // kmh: 車速（分からなければ null）。今の表示位置を返す
  step(kmh, t) {
    const dt = this.t == null ? 0 : Math.min(1, Math.max(0, (t - this.t) / 1000));
    this.t = t;
    const quiet = t - this.fixAt;
    this.stopped = kmh === 0;
    this.v = kmh != null ? kmh / 3.6 : quiet < LOST_MS ? this.gpsSpeed ?? 0 : 0;
    if (kmh != null && t - (this.stops.at(-1)?.[0] ?? -Infinity) >= 200) {
      this.stops.push([t, kmh]);
      while (this.stops[0][0] < t - KEEP_MS) this.stops.shift();
    }
    if (!this.at) return null;
    if (this.heading != null && this.v > 0 && quiet < DEAD_MS) {
      const last = this.turns.at(-1);
      if (this.axis && last && t - last[0] < 600) this.heading = wrap(this.heading + (last[this.axis.k] - this.axis.bias) * RAD * this.axis.sign * dt);
      this.at.e += this.v * dt * Math.sin(this.heading);
      this.at.n += this.v * dt * Math.cos(this.heading);
    }
    const k = 1 - Math.exp(-dt / 0.4);
    for (const x of ['e', 'n']) { const d = this.pull[x] * k; this.at[x] += d; this.pull[x] -= d; }
    return {
      lat: this.base.lat + this.at.n / M, lon: this.base.lon + this.at.e / this.base.east,
      heading: this.heading == null ? null : ((this.heading / RAD) + 360) % 360, lost: quiet > LOST_MS,
    };
  }
}

// 速いほど先まで見えるようにする
const ZOOMS = [[0, 16.4], [30, 16], [60, 15.2], [100, 14]];
export function zoomFor(kmh) {
  const v = kmh ?? 0, i = ZOOMS.findIndex(([s]) => s > v);
  if (i < 0) return ZOOMS.at(-1)[1];
  const [a, b] = [ZOOMS[i - 1], ZOOMS[i]];
  return a[1] + ((b[1] - a[1]) * (v - a[0])) / (b[0] - a[0]);
}
