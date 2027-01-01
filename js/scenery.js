// 円のデザインの背景。太陽の高さと天気に合わせた、湖と山の景色を描く。計算はこの端末の中だけで行う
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

const SHORE = 392; // 水際の高さ。画面の座標は、メーターと同じ（中央が 500, 240）
function ridge(ctx, left, right, height, fill) {
  ctx.beginPath();
  ctx.moveTo(left, SHORE + 1);
  for (let x = left; x <= right + 6; x += 6) ctx.lineTo(x, SHORE - height(x));
  ctx.lineTo(right + 6, SHORE + 1);
  ctx.fillStyle = fill;
  ctx.fill();
}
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
const PEAK = 128; // 真ん中の山の高さ
const peak = (x) => { const d = Math.abs(x - 500); return d < 13 ? PEAK - d * 0.12 : PEAK * Math.exp(-(d - 13) / 92); };

// 幅 w・高さ h の画面いっぱいに描く
export function paint(ctx, w, h, { h: sun, rising, kind }) {
  const { sort, air, colors: [top, middle, low], night, day } = skyLook(sun, rising, kind);
  const u = Math.min(w / 1000, h / 480), left = 500 - w / u / 2, right = 500 + w / u / 2, up = 240 - h / u / 2, down = 240 + h / u / 2;
  ctx.save();
  ctx.scale(u, u);
  ctx.translate(-left, -up);
  const all = (fill, y = up, to = down) => { ctx.fillStyle = fill; ctx.fillRect(left, y, right - left, to - y); };
  const fade = (y1, y2, stops) => { const g = ctx.createLinearGradient(0, y1, 0, y2); for (const [t, c] of stops) g.addColorStop(t, c); return g; };
  all(fade(up, SHORE, [[0, css(top)], [0.5, css(middle)], [1, css(low)]]));

  // 星
  let roll = dice(7);
  for (let i = 0; i < 260; i++) {
    const x = left + roll() * (right - left), y = up + roll() ** 1.3 * (SHORE - 60 - up), r = 0.5 + roll() ** 4 * 1.1, a = (0.25 + roll() * 0.65) * night * air.see;
    if (a < 0.02) continue;
    ctx.fillStyle = `rgba(225,235,255,${a})`;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, 7);
    ctx.fill();
  }
  // 太陽。2つの円の間を、高さに合わせて昇り降りする
  const sunX = 500 + (rising ? -1 : 1) * 26 * clamp(1 - sun / 50), sunY = SHORE - 8 - clamp((sun + 2) / 52) ** 0.75 * 275, warm = mix([255, 170, 95], [255, 244, 214], clamp(sun / 18));
  if (sun > -5 && air.see) {
    const a = air.see * clamp((sun + 5) / 6);
    ctx.globalCompositeOperation = 'lighter';
    glow(ctx, sunX, sunY, 300, [[0, css(warm, 0.42 * a)], [0.25, css(warm, 0.16 * a)], [0.6, css(warm, 0.04 * a)], [1, css(warm, 0)]]);
    ctx.globalCompositeOperation = 'source-over';
    glow(ctx, sunX, sunY, 21, [[0, css(mix(warm, WHITE, 0.5), a)], [0.85, css(mix(warm, WHITE, 0.25), a)], [1, css(warm, 0)]]);
  }
  // 月
  const moon = night * air.see;
  if (moon > 0.02) {
    glow(ctx, 524, 128, 110, [[0, `rgba(190,210,255,${0.26 * moon})`], [0.3, `rgba(190,210,255,${0.11 * moon})`], [0.65, `rgba(190,210,255,${0.03 * moon})`], [1, 'rgba(190,210,255,0)']]);
    ctx.fillStyle = `rgba(244,240,222,${moon})`;
    ctx.beginPath();
    ctx.arc(524, 128, 15, -1.9, 1.9);
    ctx.arc(515, 128, 15.5, 1.25, -1.25, true);
    ctx.fill();
  }
  // 雲
  const lit = mix(mix(low, WHITE, 0.45 * day + 0.06), middle, sort === 'rain' || sort === 'thunder' ? 0.6 : 0.15);
  roll = dice(31);
  if (sort === 'partly' || sort === 'fog') for (const [x, y, s] of [[440, 176, 74], [585, 228, 66], [70, 40, 120], [930, 30, 130], [20, 330, 80], [985, 320, 90], [330, 22, 70], [690, 48, 80]]) cloud(ctx, x, y, s, lit, air.cloud * 0.55, roll);
  else if (air.cloud) {
    for (let i = 0; i < 46; i++) { const y = up + (i / 46) * (SHORE - 130 - up); cloud(ctx, left + roll() * (right - left), y, 120 + roll() * 130, mix(lit, top, roll() * 0.75), 0.16, roll); }
  }
  // 稲妻。光らせず、絵のまま置く
  if (sort === 'thunder') {
    ctx.lineJoin = 'round';
    const path = new Path2D('M512,92L492,150L508,156L478,214L497,220L470,286M497,220L520,258');
    for (const [width, a] of [[16, 0.05], [9, 0.1], [4.5, 0.25], [1.8, 0.95]]) { ctx.strokeStyle = `rgba(214,222,255,${a})`; ctx.lineWidth = width; ctx.stroke(path); }
  }

  // 山
  const snowy = sort === 'snow', shade = (m) => mix(low, GROUND, m);
  ridge(ctx, left, right, (x) => Math.max(0, 34 + 15 * Math.sin(x / 71 + 1) + 9 * Math.sin(x / 29) + 4 * Math.sin(x / 11)), css(shade(0.38)));
  ridge(ctx, left, right, peak, css(shade(0.5)));
  // 雪をかぶった頂
  ctx.beginPath();
  const line = PEAK * (snowy ? 0.36 : 0.66), edge = 13 + 92 * Math.log(PEAK / line);
  ctx.moveTo(500 - edge, SHORE - line);
  for (let x = 500 - edge; x <= 500 + edge; x += 2) ctx.lineTo(x, SHORE - peak(x));
  for (let x = 500 + edge, n = 0; x > 500 - edge; x -= edge / 5, n++) ctx.lineTo(x, SHORE - Math.min(peak(x), line + (n % 2 ? 15 : 0)));
  ctx.fillStyle = css(mix(low, WHITE, 0.25 + 0.4 * day), 0.85 * (sort === 'rain' || sort === 'thunder' ? 0.45 : 1));
  ctx.fill();
  const near = (x) => Math.max(0, 15 + 9 * Math.sin(x / 53 + 2) + 4 * Math.sin(x / 17) + 1.5 * Math.sin(x / 5) + Math.abs(x - 500) * 0.035);
  ridge(ctx, left, right, near, css(snowy ? mix(shade(0.72), WHITE, 0.14) : shade(0.76)));

  // 湖。空の色を映し、手前ほど暗く
  all(fade(SHORE, down, [[0, css(shade(0.42))], [0.3, css(shade(0.74))], [1, css(GROUND)]]), SHORE);
  ctx.save();
  ctx.beginPath();
  ctx.rect(left, SHORE, right - left, down - SHORE);
  ctx.clip();
  const mirror = (x, color, a) => glow(ctx, x, SHORE, 62, [[0, css(color, a)], [0.3, css(color, a * 0.5)], [0.65, css(color, a * 0.13)], [1, css(color, 0)]], 1.1);
  if (sun > -5 && air.see) mirror(sunX, warm, 0.34 * air.see * clamp((sun + 5) / 6));
  if (moon > 0.02) mirror(524, [190, 210, 255], 0.2 * moon);
  roll = dice(5);
  for (let i = 0; i < 70; i++) { // さざ波
    const d = roll(), y = SHORE + 3 + d * (down - SHORE), len = 14 + d * 60;
    ctx.fillStyle = css(mix(low, WHITE, 0.2), 0.11 * (1 - d * 0.8));
    ctx.fillRect(left + roll() * (right - left), y, len, 0.8);
  }
  ctx.restore();
  // 対岸の灯り
  roll = dice(19);
  const lamps = clamp((4 - sun) / 9);
  for (let i = 0; i < 90 && lamps; i++) {
    const x = left + roll() * (right - left), y = SHORE - 2 - roll() * 7, a = lamps * (0.35 + roll() * 0.6);
    ctx.fillStyle = `rgba(255,${196 + roll() * 40},${130 + roll() * 60},${a})`;
    ctx.fillRect(x, y, 1.5, 1.5);
    ctx.fillStyle = `rgba(255,200,130,${a * 0.18})`;
    ctx.fillRect(x, SHORE + 2, 1.5, 7 + roll() * 14);
  }

  // 霧・雨・雪
  if (sort === 'fog') for (const [y, r, a] of [[300, 620, 0.3], [350, 760, 0.42], [392, 900, 0.46], [240, 560, 0.16]]) glow(ctx, 500 + (y % 7) * 20 - 60, y, r, [[0, css(mix(low, WHITE, 0.22 * day + 0.05), a)], [1, css(low, 0)]], 0.085);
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
