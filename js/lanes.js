// 車線の案内。交差点の手前の車線ごとの矢印（OpenStreetMap の turn:lanes）を、ルートの曲がる場所に付ける
// データ（data/lanes.json）は最初に1度だけ読み、あとは端末の中だけで探す（位置は送らない）
import { decode } from './highway-data.js';

const D = Math.PI / 180, KX = 111320, RETRY_MS = 30000;
const BEFORE_M = 60, AFTER_M = 22, OFF_M = 13, LEAN = 35; // 車線の区間の終わりが、曲がる場所の手前・先・横にどれだけ離れてよいか。向きの差（度）
// 矢印の種類と向き（度）。'-' は矢印のない車線
export const LANE_DEG = { U: 180, Q: 135, R: 90, r: 40, T: 0, l: -40, L: -90, K: -135, '-': 0 };
// 曲がる向きごとに、使える矢印。前にあるものを優先する（直進の矢印だけでは、どちらへ分かれるか分からないので使わない）
const WANT = { '-135': 'KLl', '-90': 'LlK', '-45': 'lL', '-25': 'lL', 25: 'rR', 45: 'rR', 90: 'RrQ', 135: 'QRr', back: 'UR' };

// lanes: 左から順の矢印（例 'LT,T,-,R'）、shape: 曲がる向き → [{ all: 矢印, on: 使う矢印か '' }]。決められなければ null
export function pickLanes(lanes, shape) {
  const list = lanes.split(','), want = WANT[shape];
  if (!want || list.length < 2) return null;
  const use = [...want].find((w) => list.some((l) => l.includes(w)));
  if (use) return list.map((l) => ({ all: l, on: l.includes(use) ? use : '' }));
  // 曲がる矢印がないときは、いちばん端の車線に矢印がない場合だけ、そこから曲がる
  const side = { '-90': [0, 'L'], 90: [list.length - 1, 'R'] }[shape];
  return side && list[side[0]] === '-' ? list.map((l, i) => (i === side[0] ? { all: side[1], on: side[1] } : { all: l, on: '' })) : null;
}

const turnOf = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

export class Lanes {
  constructor() { this.ends = null; this.retryAt = 0; }

  async load(now = Date.now()) {
    if (this.ends || this.loading || now < this.retryAt) return;
    this.loading = true;
    try {
      const r = await fetch(new URL('../data/lanes.json', import.meta.url));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.fill(await r.json());
    } catch { this.retryAt = now + RETRY_MS; }
    this.loading = false;
  }

  // p: 車線の区間の終わりの位置、d: そこへ入る向き（10度ごと、0-9a-z）、k: 種類の番号、t: 種類ごとの矢印
  fill({ p, d, k, t }) {
    this.ends = decode(p).map(([lat, lon], i) => ({ lat, lon, deg: parseInt(d[i], 36) * 10, lanes: t[k[i]] }));
  }

  // 道の at（始点からの距離）の近くで終わる、同じ向きの車線の区間。遠い（曲がる場所に近い）ものから
  #near({ points, run }, turn) {
    const [lon, lat] = turn.spot, kx = KX * Math.cos(lat * D);
    const from = [];
    for (let i = 0; i + 1 < points.length; i++) {
      if (run[i + 1] < turn.at - BEFORE_M || run[i] > turn.at + AFTER_M) continue;
      from.push({ x: (points[i][0] - lon) * kx, y: (points[i][1] - lat) * KX, dx: (points[i + 1][0] - points[i][0]) * kx, dy: (points[i + 1][1] - points[i][1]) * KX, run: run[i] });
    }
    const out = [];
    for (const e of this.ends) {
      const x = (e.lon - lon) * kx, y = (e.lat - lat) * KX;
      if (Math.abs(x) > 90 || Math.abs(y) > 90) continue;
      let best = null;
      for (const s of from) {
        const len = Math.hypot(s.dx, s.dy);
        if (!len || turnOf(Math.atan2(s.dx, s.dy) / D, e.deg) > LEAN) continue;
        const t = Math.max(0, Math.min(1, ((x - s.x) * s.dx + (y - s.y) * s.dy) / len ** 2)), off = Math.hypot(x - s.x - t * s.dx, y - s.y - t * s.dy);
        if (off < OFF_M && (!best || off < best.off)) best = { off, at: s.run + t * len, lanes: e.lanes };
      }
      if (best && best.at >= turn.at - BEFORE_M && best.at <= turn.at + AFTER_M) out.push(best);
    }
    return out.sort((a, b) => b.at - a.at);
  }

  // 曲がる場所に、車線を付ける。1つの道に1度だけ
  mark(route) {
    if (!this.ends || !route || route === this.marked) return;
    this.marked = route;
    for (const t of route.turns ?? []) {
      if (!t.spot || !WANT[t.shape]) continue;
      for (const e of this.#near(route, t)) if ((t.lanes = pickLanes(e.lanes, t.shape))) break;
    }
  }
}

// 車線を出し始める距離。速いほど早く
export const lanesSoon = (m, kmh) => m < Math.max(300, ((kmh ?? 0) / 3.6) * 25);
