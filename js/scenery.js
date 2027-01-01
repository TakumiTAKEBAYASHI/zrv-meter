// 円のデザインの背景。太陽の高さと天気に合わせた空と、地平線へ伸びる道を描く。自車は js/dials.js が上に置く。計算はこの端末の中だけで行う
// 運転中に目を引かないよう、動かさず、暗めの色にする
import { sunAltitude } from './sun.js';

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const mix = (a, b, m) => a.map((v, i) => v + (b[i] - v) * m);
const css = (c, alpha = 1) => `rgba(${c.map(Math.round).join(',')},${alpha})`;
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));
const WHITE = [255, 255, 255], GROUND = rgb('#05080d');

// 太陽の高度（度）ごとの、空の上・中ほど・地平線の色。朝は桃色、夕方は橙色に寄せる
const key = (h, morning, evening = morning) => ({ h, morning: morning.map(rgb), evening: evening.map(rgb) });
const SKIES = [
  key(-14, ['#04060e', '#091228', '#172c50']),
  key(-7, ['#070b1c', '#1a2148', '#4d4a7c'], ['#070a1a', '#21194a', '#6b3b5c']),
  key(-1, ['#0d1b3c', '#444a80', '#cf8a92'], ['#0e1634', '#50305f', '#cc6440']),
  key(6, ['#143761', '#5480ac', '#e3b795'], ['#15305a', '#665d86', '#dd9350']),
  key(20, ['#0d3460', '#2a669c', '#7fb0d2']),
];
// 天気ごとの、灰色に寄せる度合い・明るさ・雲の量・太陽や月や星の見え方
const AIR = {
  clear: { gray: 0, light: 1, cloud: 0, see: 1 }, partly: { gray: 0.08, light: 1, cloud: 0.5, see: 0.9 }, cloud: { gray: 0.65, light: 0.8, cloud: 1, see: 0 },
  fog: { gray: 0.7, light: 0.85, cloud: 0.3, see: 0.15 }, rain: { gray: 0.7, light: 0.6, cloud: 1, see: 0 }, snow: { gray: 0.6, light: 0.85, cloud: 0.8, see: 0 }, thunder: { gray: 0.85, light: 0.5, cloud: 1, see: 0 },
};
const SORT = { sun: 'clear', moon: 'clear', sunCloud: 'partly', moonCloud: 'partly' };

// h: 太陽の高度、rising: 朝の側か、kind: 天気（js/weather.js の種類か null）→ 空の色と天気の加減
export function skyLook(h, rising, kind) {
  const side = rising ? 'morning' : 'evening', i = clamp(SKIES.findIndex((s) => s.h > h), -1, SKIES.length);
  const b = i < 0 ? SKIES.at(-1) : SKIES[i], a = i < 0 ? b : SKIES[Math.max(0, i - 1)], m = a === b ? 0 : (h - a.h) / (b.h - a.h);
  const sort = SORT[kind] ?? (AIR[kind] ? kind : 'clear'), air = AIR[sort];
  const night = clamp((-h - 4) / 8), dim = air.light + (1 - air.light) * night * 0.9; // 夜は元から暗いので、天気ではあまり暗くしない
  const colors = a[side].map((c, n) => {
    const raw = mix(c, b[side][n], m), gray = raw[0] * 0.3 + raw[1] * 0.55 + raw[2] * 0.15;
    return mix(raw, [gray * 0.9, gray, gray * 1.14], air.gray * (1 - night * 0.45)).map((v) => v * dim);
  });
  return { sort, air, colors, night, day: clamp((h + 2) / 10) };
}

// 今の太陽の高度と、昇っていくところか。at: おおよその位置（なければ東京とみなす）
export function sunNow(ms, at) {
  const f = (t) => sunAltitude(t, at?.lat ?? 35.68, at?.lon ?? 139.77), h = f(ms);
  return { h, rising: f(ms + 60000) > h };
}

// いつも同じ並びになる乱数
const dice = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

const HORIZON = 150; // 地平線の高さ。画面の座標は、メーターと同じ（中央が 500, 240）
const LANE = 0.285; // 車線の開き具合。地平線から1下がるごとの、真ん中から線までの幅
function glow(ctx, x, y, r, stops, squash = 1) {
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(1, squash);
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, r);
  for (const [t, color] of stops) g.addColorStop(t, color);
  ctx.fillStyle = g;
  ctx.fillRect(-r, -r, r * 2, r * 2);
  ctx.restore();
}
function cloud(ctx, x, y, size, color, alpha, roll) {
  for (let i = 0; i < 9; i++) {
    const t = i / 8 - 0.5, r = size * (0.34 - Math.abs(t) * 0.36 + roll() * 0.1);
    glow(ctx, x + t * size * 1.9, y - roll() * size * 0.1, r * 1.5, [[0, css(color, alpha)], [0.45, css(color, alpha * 0.55)], [1, css(color, 0)]], 0.5);
  }
}
// 幅 w・高さ h の画面いっぱいに描く
export function paint(ctx, w, h, { h: sun, rising, kind }) {
  const { sort, air, colors: [top, middle, low], night, day } = skyLook(sun, rising, kind);
  const u = Math.min(w / 1000, h / 480), left = 500 - w / u / 2, right = 500 + w / u / 2, up = 240 - h / u / 2, down = 240 + h / u / 2, deep = down - HORIZON;
  ctx.save();
  ctx.scale(u, u);
  ctx.translate(-left, -up);
  const all = (fill, y = up, to = down) => { ctx.fillStyle = fill; ctx.fillRect(left, y, right - left, to - y); };
  const fade = (y1, y2, stops) => { const g = ctx.createLinearGradient(0, y1, 0, y2); for (const [t, c] of stops) g.addColorStop(t, c); return g; };
  const high = Math.max(up, HORIZON - 260); // 縦に長い画面でも、空の色の移り変わりは地平線の近くに収める
  all(fade(high, HORIZON, [[0, css(top)], [0.5, css(middle)], [0.88, css(low)], [1, css(mix(low, WHITE, 0.12))]]), up, HORIZON);

  // 星
  let roll = dice(7);
  for (let i = 0; i < 260; i++) {
    const x = left + roll() * (right - left), y = up + roll() ** 1.3 * (HORIZON - 8 - up), r = 0.5 + roll() ** 4 * 1.1, a = (0.25 + roll() * 0.65) * night * air.see;
    if (a < 0.02) continue;
    ctx.fillStyle = `rgba(225,235,255,${a})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 7);
    ctx.fill();
  }
  // 太陽。2つの円の間を、高さに合わせて昇り降りする
  const sunX = 500 + (rising ? -1 : 1) * 34 * clamp(1 - sun / 50), sunY = HORIZON + 2 - clamp((sun + 2) / 52) ** 0.75 * 78, warm = mix([255, 170, 95], [255, 244, 214], clamp(sun / 18));
  if (sun > -5 && air.see) {
    const a = air.see * clamp((sun + 5) / 6);
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, sunX, sunY, 210, [[0, css(warm, 0.42 * a)], [0.25, css(warm, 0.16 * a)], [0.6, css(warm, 0.04 * a)], [1, css(warm, 0)]]);
    ctx.globalCompositeOperation = 'source-over';
    glow(ctx, sunX, sunY, 13, [[0, css(mix(warm, WHITE, 0.75), a)], [0.85, css(mix(warm, WHITE, 0.6), a)], [1, css(warm, 0)]]);
  }
  // 月
  const moon = night * air.see;
  if (moon > 0.02) {
    glow(ctx, 536, 98, 90, [[0, `rgba(190,210,255,${0.26 * moon})`], [0.3, `rgba(190,210,255,${0.11 * moon})`], [0.65, `rgba(190,210,255,${0.03 * moon})`], [1, 'rgba(190,210,255,0)']]);
    ctx.fillStyle = `rgba(244,240,222,${moon})`;
    ctx.beginPath();
    ctx.arc(536, 98, 10, -1.9, 1.9);
    ctx.arc(530, 98, 10.3, 1.25, -1.25, true);
    ctx.fill();
  }
  // 雲
  const lit = mix(mix(low, WHITE, 0.45 * day + 0.06), middle, sort === 'rain' || sort === 'thunder' ? 0.6 : 0.15);
  roll = dice(31);
  if (sort === 'partly' || sort === 'fog') for (const [x, y, s] of [[448, 112, 46], [566, 126, 40], [70, 40, 120], [930, 30, 130], [366, 62, 64], [660, 74, 60], [470, 136, 34]]) cloud(ctx, x, y, s, lit, air.cloud * 0.55, roll);
  else if (air.cloud) {
    for (let i = 0; i < 60; i++) { const t = i / 60, y = up + t * (HORIZON - 14 - up); cloud(ctx, left + roll() * (right - left), y, (1 - t * 0.6) * (110 + roll() * 110), mix(lit, top, roll() * 0.75), 0.16, roll); }
  }
  // 稲妻。光らせず、絵のまま置く
  if (sort === 'thunder') {
    ctx.lineJoin = 'round';
    const path = new Path2D('M540,62L528,88L537,91L522,118L532,121L520,149M532,121L545,139');
    for (const [width, a] of [[11, 0.05], [6, 0.1], [3, 0.25], [1.2, 0.95]]) { ctx.strokeStyle = `rgba(214,222,255,${a})`; ctx.lineWidth = width; ctx.stroke(path); }
  }

  // 地面。地平線のそばだけ空の色を映し、手前ほど暗く
  const snowy = sort === 'snow', wet = sort === 'rain' || sort === 'thunder', shade = (m) => mix(low, GROUND, m);
  const floor = (m) => css(snowy ? mix(shade(m), WHITE, 0.2 * (1 - m * 0.6)) : shade(m));
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, HORIZON, right - left, deep); // 光が空へはみ出さないようにする
  ctx.clip();
  all(fade(HORIZON, down, [[0, floor(0.5)], [0.1, floor(0.72)], [0.35, floor(0.87)], [1, floor(0.97)]]), HORIZON);
  const mirror = (x, color, a) => glow(ctx, x, HORIZON, 120, [[0, css(color, a)], [0.3, css(color, a * 0.45)], [0.65, css(color, a * 0.12)], [1, css(color, 0)]], 0.55);
  if (sun > -5 && air.see) mirror(sunX, warm, 0.5 * air.see * clamp((sun + 5) / 6) * clamp(1.2 - sun / 40, 0.3));
  if (moon > 0.02) mirror(530, [190, 210, 255], 0.22 * moon);
  // 走っている車線。奥は地平線に溶ける
  const lane = (from, to, fill) => { // 真ん中からの幅（車線の半分を1とする）で、地平線の1点から広がる面
    const x = (k) => 500 + k * LANE * deep;
    ctx.beginPath();
    ctx.moveTo(500, HORIZON);
    ctx.lineTo(x(from), down);
    ctx.lineTo(x(to), down);
    ctx.fillStyle = fill;
    ctx.fill();
  };
  const road = mix(shade(0.8), [150, 170, 198], 0.16);
  lane(-1, 1, fade(HORIZON, down, [[0, css(road, 0)], [0.25, css(road, 0.5)], [0.75, css(road, 1)], [1, css(road, 0.55)]]));
  if (wet) for (const k of [-0.62, 0, 0.55]) lane(k - 0.14, k + 0.14, fade(HORIZON, down, [[0, css(low, 0.4)], [0.5, css(low, 0.2)], [1, css(low, 0)]])); // ぬれた路面の照り返し
  for (const k of [-1, 1]) for (const [half, a] of [[0.06, 0.1], [0.038, 0.16], [0.017, 0.85]]) {
    lane(k - half, k + half, fade(HORIZON, down, [[0, css([226, 236, 250], 0)], [0.12, css([226, 236, 250], a * 0.35)], [0.45, css([226, 236, 250], a)], [1, css([226, 236, 250], a)]]));
  }
  ctx.restore();
  // 地平線の光
  const edge = mix(low, WHITE, 0.3 + 0.2 * day), shine = 0.45 + 0.35 * air.see;
  glow(ctx, 500, HORIZON, 560, [[0, css(edge, 0.5 * shine)], [0.35, css(edge, 0.22 * shine)], [1, css(edge, 0)]], 0.045);
  glow(ctx, 500, HORIZON, 480, [[0, css(mix(edge, WHITE, 0.4), 0.95 * shine)], [0.5, css(edge, 0.5 * shine)], [1, css(edge, 0)]], 0.0045);
  // 地平線の街の灯り
  roll = dice(19);
  const lamps = clamp((4 - sun) / 9) * (sort === 'fog' ? 0.4 : 1);
  for (let i = 0; i < 150 && lamps; i++) {
    const x = left + roll() * (right - left), y = HORIZON - 1 - roll() ** 2 * 5, a = lamps * (0.35 + roll() * 0.6);
    ctx.fillStyle = `rgba(255,${196 + roll() * 40},${130 + roll() * 60},${a})`;
    ctx.fillRect(x, y, 1.2, 1.2);
  }

  // 霧・雨・雪
  if (sort === 'fog') for (const [y, r, a] of [[104, 560, 0.22], [132, 700, 0.4], [154, 820, 0.5], [186, 620, 0.26]]) glow(ctx, 500 + (y % 7) * 20 - 60, y, r, [[0, css(mix(low, WHITE, 0.22 * day + 0.05), a)], [1, css(low, 0)]], 0.085);
  roll = dice(43);
  if (sort === 'rain' || sort === 'thunder') {
    ctx.lineWidth = 1;
    for (let i = 0; i < 330; i++) {
      const x = left + roll() * (right - left + 40), y = up + roll() * (down - up), len = 12 + roll() * 20;
      ctx.strokeStyle = `rgba(190,215,240,${0.08 + roll() * 0.2})`;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - len * 0.24, y + len);
      ctx.stroke();
    }
  }
  if (snowy) for (let i = 0; i < 300; i++) {
    const x = left + roll() * (right - left), y = up + roll() * (down - up), r = 0.7 + roll() ** 3 * 2.3;
    glow(ctx, x, y, r * 1.5, [[0, `rgba(255,255,255,${0.35 + roll() * 0.5})`], [0.5, 'rgba(255,255,255,.4)'], [1, 'rgba(255,255,255,0)']]);
  }
  ctx.restore();
}

// デモで順に見せる、時間帯と天気
const SAMPLES = [[35, true, 'sun'], [3, false, 'sun'], [-20, false, 'moon'], [30, true, 'sunCloud'], [20, true, 'rain'], [0, true, 'sun'], [20, true, 'cloud'], [15, true, 'snow'], [-20, false, 'moonCloud'], [10, true, 'fog'], [5, false, 'thunder']];
export const demoSky = (ms) => { const [h, rising, kind] = SAMPLES[Math.floor(ms / 12000) % SAMPLES.length]; return { h, rising, kind }; };

export class Scenery {
  constructor(canvas) { this.canvas = canvas; this.level = 0; this.drawn = ''; canvas.style.visibility = 'hidden'; }

  // 濃さ（0〜1）。見えない間は描かない
  show(level) {
    if (level === this.level) return;
    this.level = level;
    this.canvas.style.opacity = level;
    this.canvas.style.visibility = level ? 'visible' : 'hidden';
    this.draw();
  }

  // look: { h, rising, kind }
  update(look) { this.look = look; this.draw(); }

  draw() {
    const { canvas, look } = this, w = canvas.clientWidth, h = canvas.clientHeight;
    if (!look || !this.level || !w || !h) return;
    const scale = Math.min(2, devicePixelRatio || 1), now = [w, h, scale, look.h.toFixed(1), look.rising, look.kind].join();
    if (now === this.drawn) return; // 同じ絵は描き直さない
    this.drawn = now;
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    paint(ctx, w, h, look);
  }
}
