// 今走っている高速道路を見分け、この先の施設を近い順に求める。
// 全国のデータ（data/highway.json）を最初に1度だけ読み、あとは端末の中だけで計算する（位置は送らない）
import { decode } from './highway-data.js';

const RAD = Math.PI / 180, CELL = 0.01;
const NEAR_M = 35, KEEP_M = 70; // 道から外れたとみなす距離。乗っている間はゆるめる
const FAST = 60, ON_MS = 4000, OFF_MS = 15000; // 並んで走る下の道と間違えないよう、この速さが続いたら高速とみなす
const FAR_M = 300000, MAX = 60;
const SAME_M = 3000; // これより近い同じ名前の出口は1つにまとめる
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const cell = (lat, lon) => `${Math.floor(lat / CELL)},${Math.floor(lon / CELL)}`;

// 点の列 [緯度, 経度] の、線分を探すための升目
class Grid {
  constructor() { this.cells = new Map(); }

  add(pts, id) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [a, b] = [pts[i], pts[i + 1]], n = Math.ceil(Math.max(Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1])) / (CELL / 2)) || 1;
      let last = '';
      for (let k = 0; k <= n; k++) {
        const key = cell(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n);
        if (key === last) continue;
        last = key;
        if (!this.cells.has(key)) this.cells.set(key, []);
        this.cells.get(key).push([id, i]);
      }
    }
  }

  // 近くの線分ごとに visit(id, 番号) を呼ぶ
  around(lat, lon, visit) {
    const y = Math.floor(lat / CELL), x = Math.floor(lon / CELL), seen = new Set();
    for (let a = y - 1; a <= y + 1; a++) for (let b = x - 1; b <= x + 1; b++) for (const hit of this.cells.get(`${a},${b}`) ?? []) {
      const key = hit[0] * 1e6 + hit[1];
      if (!seen.has(key)) { seen.add(key); visit(...hit); }
    }
  }
}

// 点 p から線分 a→b まで: 離れ（m）・線分の中の割合・線分の向き
function gap(p, a, b) {
  const kx = 111320 * Math.cos(p[0] * RAD), x = (a[1] - p[1]) * kx, y = (a[0] - p[0]) * 111320;
  const dx = (b[1] - a[1]) * kx, dy = (b[0] - a[0]) * 111320, len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, -(x * dx + y * dy) / len)) : 0;
  return { off: Math.hypot(x + t * dx, y + t * dy), t, face: Math.atan2(dx, dy) };
}
function lengths(pts) {
  const run = [0];
  for (let i = 1; i < pts.length; i++) run.push(run[i - 1] + Math.hypot((pts[i][1] - pts[i - 1][1]) * 111320 * Math.cos(pts[i][0] * RAD), (pts[i][0] - pts[i - 1][0]) * 111320));
  return run;
}
function pointAt({ pts, run }, s) {
  if (s <= 0) return pts[0];
  let a = 0, b = run.length - 1;
  if (s >= run[b]) return pts[b];
  while (b - a > 1) { const m = (a + b) >> 1; if (run[m] <= s) a = m; else b = m; }
  const k = (s - run[a]) / (run[b] - run[a] || 1);
  return [0, 1].map((i) => pts[a][i] + (pts[b][i] - pts[a][i]) * k);
}

export class Roads {
  constructor(data) {
    this.names = data.names;
    this.grid = new Grid();
    this.lines = data.lines.map((l, id) => {
      const pts = decode(l.p), run = lengths(pts);
      this.grid.add(pts, id);
      return { pts, run, names: l.n, next: l.x ?? null, spots: l.s.map(([i, kinds, name]) => ({ i, s: run[i], kinds, name })) };
    });
  }

  // 位置と向き（rad）に合う道。いま走っている線（now）を優先する
  match(lat, lon, face, limit = NEAR_M, now = -1) {
    let best = null;
    this.grid.around(lat, lon, (id, i) => {
      const { pts, run } = this.lines[id], g = gap([lat, lon], pts[i], pts[i + 1]), turn = Math.abs(wrap(g.face - face));
      if (g.off > limit || turn > 0.5) return;
      const cost = g.off + turn * 30 - (id === now ? 15 : 0);
      if (!best || cost < best.cost) best = { cost, id, i, s: run[i] + g.t * (run[i + 1] - run[i]), off: g.off };
    });
    return best;
  }

  name(id, i) { return (this.names[this.lines[id].names.findLast(([v]) => v <= i)?.[1]] ?? '').replace(/\(.*?\)/g, ''); }

  // 線をそのまま進んだ先の施設
  ahead(id, s) {
    const out = [], been = new Set();
    let base = -s;
    for (let from = s; id != null && out.length < MAX && base + from < FAR_M; ) {
      const line = this.lines[id];
      for (const p of line.spots) if (p.s > from && base + p.s < FAR_M) out.push({ kinds: p.kinds, name: p.name, m: base + p.s });
      been.add(id);
      if (!line.next || been.has(line.next[0])) break;
      base += line.run.at(-1);
      id = line.next[0];
      from = this.lines[id].run[line.next[1]];
      base -= from;
    }
    return join(out);
  }

  // ルートの上にある施設。gone: ルートの始点からの距離、out: ここで高速を降りる
  along(route) {
    const pts = route.points.map(([lon, lat]) => [lat, lon]), way = { pts, run: route.run }, grid = new Grid();
    grid.add(pts, 0);
    const near = (p, face, limit) => {
      let best = null;
      grid.around(p[0], p[1], (_, i) => {
        const g = gap(p, pts[i], pts[i + 1]);
        if (g.off <= limit && (face == null || Math.abs(wrap(g.face - face)) < 0.7) && !(best?.off <= g.off)) best = { off: g.off, gone: route.run[i] + g.t * (route.run[i + 1] - route.run[i]) };
      });
      return best;
    };
    const list = [];
    for (const line of this.lines) for (const p of line.spots) {
      const at = line.pts[p.i];
      if (!grid.cells.has(cell(at[0], at[1]))) continue;
      const b = pointAt(line, p.s - 60), face = Math.atan2((at[1] - b[1]) * Math.cos(at[0] * RAD), at[0] - b[0]);
      const hit = near(at, p.s > 1 ? face : null, 8);
      // 下を走る道と区別するため、手前でも同じ道の上にいることを確かめる
      if (!hit || (p.s > 200 && !near(pointAt(line, p.s - 150), null, 12))) continue;
      let out = false;
      if (/[IME]/.test(p.kinds) && line.run.at(-1) > p.s + 300 && !near(pointAt(line, p.s + 300), null, 20)) {
        const [a, c] = [2500, 2560].map((d) => pointAt(way, hit.gone + d));
        // 少し先でまた高速の上なら、分岐しただけ
        out = hit.gone + 2500 > route.run.at(-1) || !this.match(a[0], a[1], Math.atan2((c[1] - a[1]) * Math.cos(a[0] * RAD), c[0] - a[0]), 12);
      }
      list.push({ kinds: p.kinds, name: p.name, m: hit.gone, out });
    }
    return join(list.sort((a, b) => a.m - b.m));
  }
}

// 同じ施設の2つ目の出口や、SAとその中のスマートICをまとめる
function join(list) {
  const out = [];
  for (const p of list) {
    const same = out.findLast((o) => p.m - o.m < SAME_M && o.name === p.name && ([...p.kinds].some((k) => o.kinds.includes(k)) || (/[SP]/.test(o.kinds + p.kinds) && /M/.test(o.kinds + p.kinds))));
    if (!same) { out.push({ ...p }); continue; }
    same.kinds = [...new Set(same.kinds + p.kinds)].join('');
    if (p.out) same.out = true;
  }
  return out;
}

export class Highway {
  constructor() { this.roads = null; this.reset(); }

  reset() { Object.assign(this, { on: null, since: null, seenAt: 0, pace: null, paceAt: 0 }); }

  async load() {
    if (this.roads || this.loading) return;
    this.loading = true;
    try {
      const res = await fetch(new URL('../data/highway.json', import.meta.url), { signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      this.roads = new Roads(await res.json());
    } catch { setTimeout(() => { this.loading = false; }, 30000); } // 圏外など。あとでもう一度
  }

  // 1分ほどならした速さ（m/s）
  #speed(kmh, now) {
    const k = this.pace == null ? 1 : 1 - Math.exp(-Math.min(10000, now - this.paceAt) / 45000);
    this.paceAt = now;
    if (kmh != null) this.pace = (this.pace ?? kmh) + (kmh - (this.pace ?? kmh)) * k;
    return Math.max(20, this.pace ?? 80) / 3.6;
  }

  // 高速に乗っていなければ null。list の m は残りの距離、s は時間（秒）
  update(at, kmh, route, left, now) {
    if (!this.roads || !at || at.heading == null) return null;
    const hit = this.roads.match(at.lat, at.lon, at.heading * RAD, this.on ? KEEP_M : NEAR_M, this.on?.id ?? this.since?.id);
    if (hit) this.seenAt = now;
    if (this.on) {
      if (hit) this.on = hit;
      else if (now - this.seenAt > OFF_MS) { this.reset(); return null; }
    } else {
      if (!hit || !(kmh >= FAST)) { this.since = null; return null; }
      this.since ??= { at: now };
      this.since.id = hit.id;
      if (now - this.since.at < ON_MS) return null;
      this.on = hit;
    }
    const speed = this.#speed(kmh, now);
    let list;
    if (route && left && !left.off) {
      if (this.route !== route) { this.route = route; this.stops = this.roads.along(route); }
      list = this.stops.filter((p) => p.m > left.gone).map((p) => ({ ...p, m: p.m - left.gone }));
      const end = list.findIndex((p) => p.out);
      if (end >= 0) list = list.slice(0, end + 1);
    } else list = this.roads.ahead(this.on.id, this.on.s);
    return list.length ? { name: this.roads.name(this.on.id, this.on.i), list: list.map((p) => ({ ...p, s: p.m / speed })) } : null;
  }

  demo(gone, kmh, now) {
    if (!this.roads) return null;
    this.sample ??= (() => { const id = this.roads.lines.findIndex((l) => { const a = l.spots.findIndex((p) => p.name === '東京' && p.kinds.includes('I')), b = l.spots.findIndex((p) => p.name === '海老名'); return a >= 0 && b > a; }); return { id, s: this.roads.lines[id]?.spots.find((p) => p.name === '東京').s }; })();
    if (this.sample.id < 0) return null;
    const speed = this.#speed(kmh, now);
    return { name: 'デモ: 東名高速道路', list: this.roads.ahead(this.sample.id, this.sample.s + 100 + gone).map((p) => ({ ...p, s: p.m / speed })) };
  }
}
