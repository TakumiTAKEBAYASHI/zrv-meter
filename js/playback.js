// 記録した1回分の走行から、指定した時刻の値・G・位置を取り出す
import { STEADY_MS, median, ttl } from './poller.js';
import { TRIP } from './pids.js';
import { fuse } from './track.js';
import { Trip, fuelPids } from './trip.js';

const LOST_MS = 10000; // これより長くGPSが途切れたら、間を直線でつながない
const BAD_M = 100; // 誤差がこれより大きい位置は使わない
const number = Number.isFinite;

export function parseLog(text) {
  let log;
  try { log = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { /* 下で知らせる */ }
  if (log?.format !== 'zrv-meter-log' || !number(log.start) || !Array.isArray(log.rows) || !Array.isArray(log.supported)) {
    throw new Error('走行記録のファイルではありません');
  }
  return log;
}

// t 以前で最後の番号。なければ -1
function before(list, t) {
  let lo = 0, hi = list.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (list[m][0] <= t) lo = m + 1; else hi = m; }
  return lo - 1;
}

export class Playback {
  constructor(log) {
    this.log = log;
    this.supported = new Set(log.supported);
    this.pids = new Map();
    this.g = [];
    this.raw = []; // 測位したままの位置
    this.turns = [];
    this.duration = 0;
    const ok = (v) => number(v) || (v && typeof v === 'object' && Object.values(v).every((n) => n === null || number(n)));
    for (const r of log.rows) {
      if (!Array.isArray(r) || !number(r[0]) || r[0] < 0) continue;
      if (typeof r[1] === 'number') {
        if (!ok(r[2])) continue;
        if (!this.pids.has(r[1])) this.pids.set(r[1], []);
        this.pids.get(r[1]).push(r);
      } else if (!number(r[2]) || !number(r[3])) continue;
      else if (r[1] === 'g') this.g.push(r);
      else if (r[1] === 'y') this.turns.push(r);
      else if (r[1] === 'p' && Math.abs(r[2]) < 85) this.raw.push(r);
      this.duration = Math.max(this.duration, r[0]);
    }
    for (const list of [...this.pids.values(), this.g, this.raw, this.turns]) list.sort((a, b) => a[0] - b[0]);
    const fused = fuse(this.raw, this.pids.get(0x0d) ?? [], this.turns);
    this.raw = this.raw.filter((p) => !(p[4] > BAD_M));
    this.fused = fused?.places.length ? fused.places : null;
    this.gyro = !!fused?.gyro;
    this.correct(true);
    this.trip = this.#trip();
  }

  // 記録の始めから数えた燃費とEV比率。[時刻, 結果] の列
  #trip() {
    const trip = new Trip(), times = new Set([0x0c, 0x0d, ...fuelPids(this.supported)].flatMap((p) => (this.pids.get(p) ?? []).map((r) => r[0])));
    return [...times].sort((a, b) => a - b).map((t) => {
      trip.tick((pid) => this.value(pid, t), this.supported, t);
      return [t, trip.result];
    });
  }

  // 補正後の位置を使うか、測位のままを使うか
  correct(on) { this.places = (on && this.fused) || this.raw; }

  // GPSが途切れていて、車速などから推定している時刻か
  estimated(t) {
    if (this.places !== this.fused) return false;
    const r = this.raw[before(this.raw, t)];
    return !r || t - r[0] > 5000;
  }

  value(pid, t) {
    if (pid === TRIP) return this.trip[before(this.trip, t)]?.[1] ?? null;
    const list = this.pids.get(pid) ?? [];
    const last = before(list, t);
    const r = list[last];
    if (!r || t - r[0] >= ttl(pid)) return null;
    if (!STEADY_MS.has(pid)) return r[2];
    return median(list.slice(before(list, t - STEADY_MS.get(pid)) + 1, last + 1).map((n) => n[2]));
  }

  motion(t) {
    const r = this.g[before(this.g, t)];
    return r && t - r[0] < 1000 ? { lat: r[2], long: r[3] } : null;
  }

  // { index, lat, lon, heading（北=0、時計回り） }。最初の測位より前は最初の位置
  place(t) {
    const list = this.places;
    if (!list.length) return null;
    const index = Math.max(0, before(list, t));
    const a = list[index], b = list[index + 1];
    const k = b && b[0] - a[0] <= LOST_MS ? Math.max(0, Math.min(1, (t - a[0]) / (b[0] - a[0] || 1))) : 0;
    return { index, lat: a[2] + (b ? b[2] - a[2] : 0) * k, lon: a[3] + (b ? b[3] - a[3] : 0) * k, heading: this.#heading(index), lost: t - a[0] > LOST_MS };
  }

  // 止まっているときにふらつかないよう、10m以上離れた点との向きを使う
  #heading(index) {
    const at = this.places[index];
    const far = (step) => {
      for (let i = index + step; this.places[i] && Math.abs(i - index) < 120; i += step) {
        const p = this.places[i];
        const y = (p[2] - at[2]) * 111320, x = (p[3] - at[3]) * 111320 * Math.cos((at[2] * Math.PI) / 180);
        if (Math.hypot(x, y) > 10) return (Math.atan2(x * step, y * step) * 180) / Math.PI;
      }
      return null;
    };
    return far(1) ?? far(-1);
  }

  // 地図に引く線。途切れたところで分ける
  lines(to = this.places.length) {
    const out = [];
    this.places.slice(0, to).forEach((p, i, all) => {
      if (!i || p[0] - all[i - 1][0] > LOST_MS) out.push([]);
      out.at(-1).push(p);
    });
    return out;
  }
}
