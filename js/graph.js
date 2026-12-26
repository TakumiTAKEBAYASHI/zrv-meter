// 走行記録のグラフ。単位ごとに1段ずつ、時間の軸をそろえて縦に並べる
import { METRICS, shown, toDisplay } from './metrics.js';
import { ttl } from './poller.js';

const G_GAP_MS = 1000;
const metric = (id, name, color) => ({ id, name: name ?? METRICS[id].label, color });
const INK = '#c4cad2';
// zero: 0 を必ず含める、span: 縦軸の最小の幅（わずかな変化を大げさに見せない）、range: 固定の範囲
export const GRAPHS = [
  { id: 'speed', label: '車速', series: [metric('speed', '車速', INK)], zero: true, span: 40 },
  { id: 'power', label: '出力', series: [metric('enginePower', 'エンジン', '#d95926'), metric('hybridPower', 'ハイブリッド', '#3987e5')], zero: true, span: 40 },
  { id: 'soc', label: '電池残量', series: [metric('soc', 'HVバッテリー', INK)], span: 20 },
  { id: 'rpm', label: '回転数', series: [metric('rpm', '回転数', INK)], zero: true, span: 2000 },
  { id: 'g', label: 'G', series: [{ g: 3, name: '前後（加速＋）', color: '#199e70' }, { g: 2, name: '左右（右折＋）', color: '#c98500' }], zero: true, span: 0.4 },
  { id: 'fuel', label: '燃料', series: [metric('fuelLevel', '燃料残量', INK)], range: [0, 100] },
  { id: 'coolant', label: '水温', series: [metric('coolant', '水温', INK)], span: 20 },
  { id: 'volts', label: 'HV電圧', series: [metric('hvVoltage', 'HV電圧', INK)], span: 20 },
  { id: 'amps', label: 'HV電流', series: [metric('hvCurrent', 'HV電流', INK)], zero: true, span: 40 },
  { id: 'aux', label: '12V', series: [metric('aux12v', '12V系電圧', INK)], span: 2 },
  { id: 'intake', label: '吸気圧', series: [metric('intakePressure', '吸気圧', INK)], zero: true, span: 40 },
];
const FIRST = ['speed', 'power', 'soc'];

const at = (play, s, t) => (s.g ? play.motion(t)?.[s.g === 2 ? 'lat' : 'long'] ?? null
  : METRICS[s.id].value((pid) => play.value(pid, t), play.supported));

export function hasData(play, s) {
  if (s.g) return play.g.length > 0;
  const pids = METRICS[s.id].pids(play.supported);
  return pids.length > 0 && pids.every((p) => play.pids.has(p));
}

// 記録のある時刻すべての値。[[時刻, 値], …]。途切れたところには [時刻, null] を入れる
export function collect(play, s) {
  const pids = s.g ? [] : METRICS[s.id].pids(play.supported);
  const times = s.g ? play.g.map((r) => r[0]) : [...new Set(pids.flatMap((p) => (play.pids.get(p) ?? []).map((r) => r[0])))].sort((a, b) => a - b);
  const gap = s.g ? G_GAP_MS : Math.max(...pids.map(ttl));
  const out = [];
  let last = null;
  for (const t of times) {
    if (last != null && t - last > gap) out.push([last + 1, null]);
    const v = s.g ? at(play, s, t) : shown(METRICS[s.id], at(play, s, t));
    out.push([t, v]);
    last = t;
  }
  return out;
}

// 画面の1列ごとに最小と最大を残して間引く（一瞬の山や谷を消さない）
export function thin(points, from, to, columns) {
  const step = (to - from) / columns;
  const out = [];
  let col = null, low, high;
  const flush = () => {
    if (!low) return;
    out.push(...(low === high ? [low] : low[0] < high[0] ? [low, high] : [high, low]));
    low = high = undefined;
  };
  let i = points.findIndex((p) => p[0] >= from);
  if (i < 0) i = points.length;
  for (i = Math.max(0, i - 1); i < points.length; i++) { // 端で線が切れないよう、範囲の外の点も1つずつ使う
    const p = points[i];
    if (p[1] == null) { flush(); col = null; out.push(p); if (p[0] > to) break; continue; }
    const c = Math.floor((p[0] - from) / step);
    if (c !== col) { flush(); col = c; }
    if (!low || p[1] < low[1]) low = p;
    if (!high || p[1] > high[1]) high = p;
    if (p[0] > to) break;
  }
  flush();
  return out;
}

const nice = (raw) => { const e = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 5, 10].find((n) => n * e >= raw * 0.999) * e; };
// 縦軸の範囲と目盛り
export function scale(values, { zero, span = 1, range } = {}) {
  let [lo, hi] = range ?? [Infinity, -Infinity];
  if (!range) {
    for (const v of values) if (v != null) { if (v < lo) lo = v; if (v > hi) hi = v; }
    if (lo > hi) [lo, hi] = [0, span];
    if (zero) { lo = Math.min(0, lo); hi = Math.max(0, hi); }
    if (hi - lo < span) { if (zero && lo === 0) hi = span; else { const m = (lo + hi) / 2; lo = m - span / 2; hi = m + span / 2; } }
  }
  const step = nice((hi - lo) / 3);
  lo = Math.floor(lo / step + 1e-9) * step;
  hi = Math.ceil(hi / step - 1e-9) * step;
  const ticks = Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => Number((lo + i * step).toFixed(6)));
  return { lo, hi, ticks };
}

// 時間の目盛り。きりのよい間隔で、多くても count 本
export function timeTicks(from, to, count) {
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200].map((s) => s * 1000).find((s) => (to - from) / s <= count) ?? 14400000;
  const out = [];
  for (let t = Math.ceil(from / step) * step; t <= to; t += step) out.push(t);
  return out;
}

const NS = 'http://www.w3.org/2000/svg';
const S = (tag, attrs, text) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text != null) n.textContent = text; return n; };
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls ?? '', textContent: text ?? '' });
const LEFT = 40, RIGHT = 8, HEIGHT = 70, TOP = 6, BOTTOM = 6;
const STORE = 'zrv-graphs';

export class GraphView {
  // ui: { chips, panels, axis, zoomIn, zoomOut }、seek(時刻): なぞったとき、clock(ms) → 文字
  constructor(ui, seek, clock) {
    Object.assign(this, { ui, seek, clock });
    this.on = new Set(FIRST);
    try { const saved = JSON.parse(localStorage.getItem(STORE)); if (Array.isArray(saved)) this.on = new Set(saved.filter((id) => GRAPHS.some((g) => g.id === id))); } catch { /* 初期の並びを使う */ }
    ui.zoomIn.onclick = () => this.#zoom(0.5);
    ui.zoomOut.onclick = () => this.#zoom(2);
    const move = (e) => {
      if (!this.play || (e.type === 'pointermove' && !e.buttons)) return;
      const box = ui.panels.getBoundingClientRect();
      const k = (e.clientX - box.left - LEFT) / (this.width - LEFT - RIGHT);
      this.seek(this.from + Math.max(0, Math.min(1, k)) * this.span, true);
    };
    ui.panels.addEventListener('pointerdown', move);
    ui.panels.addEventListener('pointermove', move);
  }

  open(play) {
    this.play = play;
    this.cache = new Map();
    this.from = 0;
    this.span = Math.max(1000, play.duration);
    this.ui.chips.replaceChildren(...GRAPHS.map((g) => {
      const b = el('button', '', g.label);
      b.disabled = !g.series.some((s) => hasData(play, s));
      b.setAttribute('aria-pressed', !b.disabled && this.on.has(g.id));
      b.onclick = () => {
        if (!this.on.delete(g.id)) this.on.add(g.id);
        b.setAttribute('aria-pressed', this.on.has(g.id));
        try { localStorage.setItem(STORE, JSON.stringify([...this.on])); } catch { /* 今回だけ使う */ }
        this.#build();
      };
      return b;
    }));
    this.#build();
  }

  #zoom(k) {
    if (!this.play) return;
    const full = Math.max(1000, this.play.duration);
    this.span = Math.max(Math.min(10000, full), Math.min(full, this.span * k));
    this.from = Math.max(0, Math.min(full - this.span, this.time - this.span / 2));
    this.drawn = '';
  }

  #data(s) {
    const key = s.id ?? `g${s.g}`;
    if (!this.cache.has(key)) this.cache.set(key, collect(this.play, s));
    return this.cache.get(key);
  }

  #build() {
    this.rows = GRAPHS.filter((g) => this.on.has(g.id)).map((g) => {
      const series = g.series.filter((s) => hasData(this.play, s));
      if (!series.length) return null;
      const box = el('section', 'graph');
      const head = el('p', 'graph-head');
      const values = series.map((s) => {
        const item = el('span');
        const mark = el('i');
        mark.style.background = s.color;
        const value = el('b');
        item.append(mark, `${s.name} `, value);
        head.append(item);
        return value;
      });
      const svg = S('svg', { height: HEIGHT, role: 'img', 'aria-label': `${g.label}のグラフ` });
      const y = scale(series.flatMap((s) => this.#data(s).map((p) => p[1])), g);
      box.append(head, svg);
      return { g, series, values, svg, y, box };
    }).filter(Boolean);
    this.ui.panels.replaceChildren(...this.rows.map((r) => r.box));
    if (!this.rows.length) this.ui.panels.append(el('p', 'graph-none', '上のボタンで、見たい項目を選んでください'));
    this.drawn = '';
  }

  #x(t) { return LEFT + ((t - this.from) / this.span) * (this.width - LEFT - RIGHT); }

  #plot() {
    const w = this.width, to = this.from + this.span;
    const ticks = timeTicks(this.from, to, Math.max(2, Math.floor(w / 80)));
    for (const { series, svg, y } of this.rows) {
      const Y = (v) => TOP + (1 - (v - y.lo) / (y.hi - y.lo)) * (HEIGHT - TOP - BOTTOM);
      svg.setAttribute('width', w);
      svg.replaceChildren(
        ...ticks.map((t) => S('line', { x1: this.#x(t), x2: this.#x(t), y1: TOP, y2: HEIGHT - BOTTOM, class: 'graph-grid' })),
        ...y.ticks.flatMap((v) => [
          S('line', { x1: LEFT, x2: w - RIGHT, y1: Y(v), y2: Y(v), class: v === 0 ? 'graph-grid zero' : 'graph-grid' }),
          S('text', { x: LEFT - 5, y: Y(v) + 4, class: 'graph-tick end' }, v),
        ]));
      const area = S('svg', { x: LEFT, y: 0, width: w - LEFT - RIGHT, height: HEIGHT, overflow: 'hidden' });
      for (const s of series) {
        let d = '', pen = 'M';
        for (const [t, v] of thin(this.#data(s), this.from, to, w - LEFT - RIGHT)) {
          if (v == null) { pen = 'M'; continue; }
          d += `${pen}${(this.#x(t) - LEFT).toFixed(1)},${Y(v).toFixed(1)}`;
          pen = 'L';
        }
        area.append(S('path', { d, class: 'graph-line', stroke: s.color }));
      }
      svg.append(area, S('line', { y1: 0, y2: HEIGHT, class: 'graph-now' }));
    }
    this.ui.axis.replaceChildren(...ticks.map((t) => {
      const n = el('span', '', this.clock(t));
      n.style.left = `${Math.max(16, Math.min(w - 18, this.#x(t)))}px`;
      return n;
    }));
    const full = Math.max(1000, this.play.duration);
    this.ui.zoomIn.disabled = this.span <= Math.min(10000, full);
    this.ui.zoomOut.disabled = this.span >= full;
  }

  // 毎フレーム呼ぶ。表示範囲が変わったときだけ線を引き直す
  draw(t) {
    const w = this.ui.panels.clientWidth;
    if (!this.play || !w) return;
    this.time = t;
    this.width = w;
    // 拡大中は、今の位置が見えるように範囲を送る
    if (t < this.from) this.from = Math.max(0, t - this.span * 0.1);
    else if (t > this.from + this.span) this.from = Math.min(this.play.duration - this.span, t - this.span * 0.1);
    const view = `${w} ${this.from} ${this.span}`;
    if (view !== this.drawn) { this.drawn = view; this.shownAt = null; this.#plot(); }
    if (this.shownAt === t) return;
    this.shownAt = t;
    for (const { series, values, svg } of this.rows) {
      const line = svg.lastChild;
      line.setAttribute('x1', this.#x(t));
      line.setAttribute('x2', this.#x(t));
      series.forEach((s, i) => {
        const v = at(this.play, s, t);
        const d = s.g ? { text: v == null ? '--' : v.toFixed(2), unit: 'G' } : toDisplay(METRICS[s.id], v);
        const text = `${d.text} ${d.unit}`;
        if (values[i].textContent !== text) values[i].textContent = text;
      });
    }
  }
}
