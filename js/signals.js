// 信号のある交差点の位置と名前。全国のデータ（data/signals.json）を最初に1度だけ読み、あとは端末の中だけで探す（位置は送らない）
import { decode } from './highway-data.js';

const CELL = 0.01, KX = 111320, TURN_M = 45; // 曲がる場所と同じ交差点とみなす距離
const RETRY_MS = 30000;
const key = (y, x) => y * 1e5 + x;
const NAMELESS = new Set([-25, 25, 'round', 'goal']); // 分岐・ロータリー・目的地には、交差点の名前を付けない

export class Signals {
  constructor() { this.points = null; this.cells = new Map(); this.retryAt = 0; }

  async load(now = Date.now()) {
    if (this.points || this.loading || now < this.retryAt) return;
    this.loading = true;
    try {
      const r = await fetch(new URL('../data/signals.json', import.meta.url));
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      this.fill(await r.json());
    } catch { this.retryAt = now + RETRY_MS; }
    this.loading = false;
  }

  fill({ n, p }) {
    const names = n ? n.split('\n') : [];
    this.points = decode(p).map(([lat, lon], i) => ({ lat, lon, name: names[i] ?? '' }));
    for (const s of this.points) {
      const k = key(Math.floor(s.lat / CELL), Math.floor(s.lon / CELL));
      if (!this.cells.has(k)) this.cells.set(k, []);
      this.cells.get(k).push(s);
    }
  }

  // m 以内の信号
  around(lat, lon, m) {
    const c = Math.cos((lat * Math.PI) / 180), dy = m / KX, dx = dy / c, out = [];
    for (let y = Math.floor((lat - dy) / CELL); y <= Math.floor((lat + dy) / CELL); y++) for (let x = Math.floor((lon - dx) / CELL); x <= Math.floor((lon + dx) / CELL); x++) {
      for (const s of this.cells.get(key(y, x)) ?? []) { const d = Math.hypot(s.lat - lat, (s.lon - lon) * c) * KX; if (d <= m) out.push({ s, d }); }
    }
    return out;
  }

  nameAt(lat, lon) { return this.around(lat, lon, TURN_M).sort((a, b) => a.d - b.d)[0]?.s.name ?? ''; }

  // 曲がる場所に、交差点の名前を付ける。1つの道に1度だけ
  name(route) {
    if (!this.points || !route || route === this.named) return;
    this.named = route;
    for (const t of route.turns ?? []) if (t.spot && !NAMELESS.has(t.shape)) t.cross = this.nameAt(t.spot[1], t.spot[0]);
  }
}
