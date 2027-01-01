// 横画面用のメーター（SVG）。座標は 1000×480 の仮想画面
import { config } from './config.js';
import { METRICS } from './metrics.js';
import { RANGE_NAMES } from './pids.js';
import { buildCar } from './car.js';
import { WHEELS, tireAlert } from './tires.js';
import { onBand, slide } from './slide.js';
import { NO_FLOW, flowOf } from './flow.js';
import { buildDials, lowFor, onDial } from './dials.js';

const NS = 'http://www.w3.org/2000/svg';
const S = (tag, attrs = {}, text) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (text != null) n.textContent = text;
  return n;
};
const CREDIT_LINE = 21; // 背景の地図の下の端で、権利の表記1行に空ける高さ（px）
const BAND = 412; // 地図を広げたときの、帯の上端（赤い線）
const clamp = (x) => Math.max(0, Math.min(1, x));

// タコメーターの線: 斜めの直線 → 円弧 → 水平線
const ANGLE = (48 * Math.PI) / 180;
const LINE1 = 118, RADIUS = 80, ARC = RADIUS * ANGLE, LINE2 = 560;
const TOTAL = LINE1 + ARC + LINE2;
const START = [92, 188];
// t(0〜1) の位置から、外側へ off だけ離れた点
function tach(t, off = 0) {
  const d = t * TOTAL;
  const l = Math.min(d, LINE1);
  const turned = Math.max(0, Math.min(d - LINE1, ARC)) / RADIUS;
  const a = ANGLE - turned; // 進行方向（右上向きの角度）
  const flat = Math.max(0, d - LINE1 - ARC);
  const x = START[0] + l * Math.cos(ANGLE) + RADIUS * (Math.sin(ANGLE) - Math.sin(a)) + flat;
  const y = START[1] - l * Math.sin(ANGLE) - RADIUS * (Math.cos(a) - Math.cos(ANGLE));
  return [x - off * Math.sin(a), y - off * Math.cos(a)];
}
function tachPath(from, to, off = 0) {
  const pts = Array.from({ length: 61 }, (_, i) => tach(from + ((to - from) * i) / 60, off).map((n) => n.toFixed(1)).join(','));
  return `M${pts.join('L')}`;
}

// pathLength=1 の線を、割合 f まで表示する
const setLength = (path, f) => { path.style.strokeDashoffset = 1 - clamp(f); };
const gaugeLine = (d, cls) => S('path', { d, class: `meterline ${cls}`, pathLength: 1 });

// 残量の絵。[塗り, 線, 中心のx, 中心のy]
const LEVEL_ICONS = {
  // 車のバッテリー（端子2つと −/＋）
  soc: ['M5,0H13V5H5ZM27,0H35V5H27Z', 'M3,6H37Q39,6 39,8V27Q39,29 37,29H3Q1,29 1,27V8Q1,6 3,6ZM6,17.5H15M25,17.5H34M29.5,13V22', 20, 14.7],
  // 給油機
  fuelLevel: ['M0,30V3Q0,0 3,0H15Q18,0 18,3V30ZM3.5,4V12H14.5V4ZM-2,30H20V33H-2Z', 'M18,15H20Q23,15 23,18V24Q23,27 25.5,27Q28,27 28,24V10L22,4', 13, 16.5],
};
// x, y は絵の中心
const levelIcon = (id, x, y, size = 0.75) => {
  const [solid, line, cx, cy] = LEVEL_ICONS[id];
  const g = S('g', { class: 'icon', role: 'img', 'aria-label': METRICS[id].label, transform: `translate(${x - cx * size} ${y - cy * size}) scale(${size})` });
  g.append(S('path', { d: solid, class: 'solid' }), S('path', { d: line, class: 'line' }));
  return g;
};

// g: { read: () => {lat, long} | null, state: () => 状態, start: () => センサー開始,
//      calibrate: (say) => 0G合わせ。結果の文を返す }
// lampState: () => 点灯中のランプ（car.js の set() に渡す形）
// tireState: () => { fl, fr, rl, rr }（各 { kPa, temp } か null）。受信していなければ null。省くと空気圧の画面を出さない
// map: { box: SVGの下に敷く地図の要素, change: (表示中か, 操作で選んだか) => {}, weather: () => 気温と天気 }。省くと地図の画面を出さない
export function buildCluster(svg, g, lampState, tireState, map) {
  const c = config.landscape;
  const updates = [];
  // 地図を全面に広げると、赤い線は下へ移って帯のふちになる。upper（タコメーター）と lower（下半分）は消え、
  // core（速度・レンジ・EVマーク）は帯へ移り、band（帯だけの項目）が現れる
  const upper = S('g'), core = S('g'), lower = S('g', { class: 'lower' }), band = S('g', { class: 'band' });
  let layer = upper;
  const add = (...nodes) => layer.append(...nodes);
  // 広げ方。m は 0（通常）〜1（地図が全面）
  const squeezes = [];
  const mix = (a, b, m) => a + (b - a) * m;
  // 点 from を to へ動かしながら、大きさを size 倍にする
  const shift = (node, from, to, size) => {
    const g = S('g');
    g.append(node);
    squeezes.push((m) => {
      const k = mix(1, size, m);
      g.setAttribute('transform', `translate(${mix(from[0], to[0], m) - from[0] * k} ${mix(from[1], to[1], m) - from[1] * k}) scale(${k})`);
    });
    return g;
  };
  const on = (id, draw) => updates.push({ id, draw });

  svg.innerHTML = `<defs>
    <radialGradient id="glow" gradientUnits="userSpaceOnUse" cx="500" cy="322" r="200">
      <stop offset="0" class="glow-in"/><stop offset=".55" class="glow-mid" stop-opacity=".75"/><stop offset="1" class="glow-mid" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="edge" x1="0" x2="1"><stop offset="0" class="edge-stop" stop-opacity="0"/><stop offset=".12" class="edge-stop"/><stop offset=".88" class="edge-stop"/><stop offset="1" class="edge-stop" stop-opacity="0"/></linearGradient>
    <linearGradient id="sep" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".7"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
    <linearGradient id="tach" gradientUnits="userSpaceOnUse" x1="90" x2="770" y1="0" y2="0"><stop offset="0" stop-color="#7a1f12"/><stop offset=".3" stop-color="#85501f"/><stop offset="1" stop-color="#93852a"/></linearGradient>
    <pattern id="hex" width="9" height="15.6" patternUnits="userSpaceOnUse">
      <path fill="#ff3b30" d="M4.5 .6 8.2 2.7V7L4.5 9.1.8 7V2.7ZM0 8.4 3.7 10.5V14.8L0 16.9ZM9 8.4V16.9L5.3 14.8V10.5Z"/>
    </pattern>
  </defs>`;
  const backdrop = S('path', { class: 'backdrop' });
  // 標準のデザイン。左右のスワイプで、2つの円のデザイン（dials）と入れ替わる
  const standard = S('g');
  standard.append(backdrop, upper, core, lower, band);
  svg.append(standard);
  let dials = null, design = 0;
  // 円のデザインで、地図を背景に出すか（back）と、その途中の度合い（behind、0〜1）
  let back = false, behind = 0, fade = null, low; // low: 背景に地図があるときの、円の中心の高さ

  // ---- タコメーター ----
  const red = c.redFrom / c.rpmMax;
  const fill = gaugeLine(tachPath(0, 1), 'tach-fill');
  // 針の手前ほど明るくなる光。長さの違う帯を重ねて作る
  const glow = Array.from({ length: 28 }, (_, i) => 0.24 * ((i + 1) / 28) ** 1.4).map((len) => ({ len, path: S('path', { d: tachPath(0, 1), class: 'tach-glow', pathLength: 1 }) }));
  glow.push({ len: 0.006, path: S('path', { d: tachPath(0, 1), class: 'tach-tip', pathLength: 1 }) });
  for (const { len, path } of glow) path.style.strokeDasharray = `${len} 2`;
  const art = S('g');
  add(art);
  art.append(S('path', { d: tachPath(0, 1), class: 'tach-band' }),
    S('path', { d: tachPath(red, 1), class: 'tach-red' }), fill, ...glow.map((g) => g.path),
    S('path', { d: tachPath(0, 1, 22), class: 'tach-edge' }),
    S('path', { d: tachPath(0, 1, -18), class: 'tach-scale' }));
  const steps = c.rpmMax / 1000;
  for (let i = 0; i <= steps * 10; i++) {
    const t = i / (steps * 10);
    const major = i % 10 === 0;
    const [x1, y1] = tach(t, -18);
    const [x2, y2] = tach(t, major ? -28 : i % 5 === 0 ? -25 : -21);
    art.append(S('line', { x1, y1, x2, y2, class: major ? 'tick major' : 'tick' }));
    if (major) {
      const [x, y] = tach(t, -45);
      add(S('text', { x, y: y + 9, class: `num mid${t >= red ? ' hot' : ''}` }, i / 10));
    }
  }
  add(S('text', { x: 34, y: 92, class: 'small' }, '×1000 rpm'));
  const rpm = S('text', { x: 345, y: 212, class: 'value end', 'font-size': 34 });
  add(rpm, S('text', { x: 351, y: 212, class: 'small' }, 'rpm'));

  // ---- 中央の赤いくぼみと速度 ----
  layer = core;
  const glowArea = S('path', { fill: 'url(#glow)' }), divider = S('path', { class: 'divider' });
  const glowFill = svg.querySelector('#glow');
  add(glowArea, divider);
  squeezes.push((m) => {
    const Y = (y) => (mix(238, BAND, m) + (y - 238) * mix(1, -0.55, m)).toFixed(1); // 広げると、くぼみが山になる
    const basin = `Q368,${Y(238)} 382,${Y(250)}L440,${Y(304)}Q456,${Y(320)} 478,${Y(320)}H522Q544,${Y(320)} 560,${Y(304)}L618,${Y(250)}Q632,${Y(238)} 650,${Y(238)}`;
    glowArea.setAttribute('d', `M350,${Y(238)}${basin}L640,${mix(120, 560, m)}H360Z`);
    divider.setAttribute('d', `M${mix(60, 0, m)},${Y(238)}H350${basin}H${mix(940, 1000, m)}`);
    glowFill.setAttribute('cy', mix(322, 470, m));
    glowFill.setAttribute('r', mix(200, 130, m));
    // 線より下は帯。画面の左右と下の余白までふさぐ
    backdrop.setAttribute('d', m ? `M-600,${Y(238)}H350${basin}H1600V900H-600Z` : '');
  });
  const speed = S('text', { x: 500, y: 276, class: 'value mid', 'font-size': 128, 'aria-label': METRICS.speed.label });
  const unit = S('text', { x: 500, y: 306, class: 'unit mid' }, 'km/h');
  squeezes.push((m) => { unit.style.opacity = Math.abs(1 - 2 * m); }); // 数字の上を横切る間は消す
  add(shift(speed, [500, 276], [500, 464], 0.68), shift(unit, [500, 306], [586, 463], 0.8));
  let kmh = 0;
  on('speed', (d, raw) => {
    if (speed.textContent.length !== d.text.length) {
      // 3桁は、くぼみの赤い線にかからない大きさにして、上下の中央をそろえる
      const long = d.text.length > 2;
      speed.setAttribute('font-size', long ? 92 : 128);
      speed.setAttribute('y', long ? 264 : 276);
    }
    speed.textContent = d.text;
    kmh = raw ?? 0;
  });

  // シフトレンジ。読めていないときは出さない
  const range = S('g', { class: 'range', role: 'img' });
  const mark = S('rect', { y: 183, width: 34, height: 38, rx: 6, class: 'range-now' });
  const letters = RANGE_NAMES.map((n, i) => S('text', { x: 700 + i * 40, y: 213, class: 'mid' }, n));
  range.append(mark, ...letters);
  range.style.display = 'none';
  add(shift(range, [760, 213], [98, 454], 0.75));
  squeezes.push((m) => { range.style.opacity = Math.max(0, Math.abs(1 - 2 * m) * 2 - 1); }); // 速度の上を横切る間は消す
  on('shiftRange', (_, raw) => {
    range.style.display = raw == null ? 'none' : '';
    range.setAttribute('aria-label', `シフトレンジ ${RANGE_NAMES[raw] ?? '不明'}`);
    mark.style.display = RANGE_NAMES[raw] ? '' : 'none';
    if (RANGE_NAMES[raw]) mark.setAttribute('x', 683 + raw * 40);
    letters.forEach((n, i) => n.classList.toggle('now', i === raw));
  });

  // EVマーク（ZR-Vの純正メーターに合わせた字形）。エンジン停止中だけ出す
  const EV = 'M205,130H510L498,188H262L255,222H485L475,268H243L234,305H482L450,375H125L115,345L175,150ZM530,130H625V310L815,130H905L890,165L680,378H530Z';
  const evMark = () => {
    const g = S('g', { class: 'ev-mark', role: 'img', 'aria-label': 'EV走行' });
    // 太さの違う薄い線を重ねて、にじむ光にする
    for (let w = 150; w >= 24; w -= 14) g.append(S('path', { d: EV, class: 'halo', 'stroke-width': w }));
    g.append(S('path', { d: EV, class: 'body' }));
    g.style.display = 'none';
    return g;
  };
  const mode = evMark();
  mode.setAttribute('transform', 'translate(88.3 372) scale(.058)');
  add(shift(mode, [88, 372], [160, 432], 0.95));
  // ---- 後ろから見た車（中央下。車両情報とタップで切り替え） ----
  const carBox = S('svg', { x: 350, y: 322, width: 300, height: 158, 'aria-label': '車のランプ' });
  const car = c.showCar ? buildCar(carBox) : null;
  // ウインカーの矢印（シフトランプの両脇）。車のアイコンと同時に点滅する
  const arrows = (car ? [['left', 190, 1], ['right', 810, -1]] : []).map(([side, x, flip]) => {
    const arrow = S('path', { d: 'M-24,0L-2,-19V-8H22V8H-2V19Z', transform: `translate(${x} 25) scale(${flip} 1)`, class: 'turn', role: 'img', 'aria-label': side === 'left' ? '左ウインカー' : '右ウインカー' });
    add(shift(arrow, [x, 25], [500 - flip * 150, 446], 0.85)); // 地図を広げたときは、速度の両脇
    return { side, arrow };
  });
  let carShown = '';
  const drawCar = () => {
    if (!car) return;
    const on = lampState();
    const key = JSON.stringify(on);
    if (key !== carShown) {
      carShown = key;
      car.set(on);
      dials?.lamps(on);
      for (const { side, arrow } of arrows) arrow.classList.toggle('lit', !!on[side]);
    }
  };

  // ---- シフトランプ（左右の外側から中央へ点灯） ----
  layer = upper;
  const PAIRS = 6;
  const lamps = S('g', { class: 'lamps' });
  const pairs = Array.from({ length: PAIRS }, (_, i) => [-1, 1].map((side) => {
    const lamp = S('circle', { cx: 500 + side * (22 + 44 * (PAIRS - 1 - i)), cy: 24, r: 8.5, class: `lamp${i < 2 ? '' : ' hot'}` });
    lamps.append(lamp);
    return lamp;
  }));
  add(lamps);
  const { from, to } = c.shiftLamps;
  const setLamps = (value) => {
    pairs.forEach((pair, i) => {
      const lit = value >= from + ((to - from) * i) / (PAIRS - 1);
      for (const lamp of pair) lamp.classList.toggle('lit', lit);
    });
    lamps.classList.toggle('blink', value >= c.redFrom);
  };

  // 受信は毎秒数回なので、間を補ってなめらかに動かす
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let target = 0, shown = 0, last = performance.now();
  const animate = (now) => {
    const dt = now - last;
    last = now;
    if (shown !== target) {
      shown += (target - shown) * (still.matches ? 1 : 1 - Math.exp(-dt / 110));
      if (Math.abs(target - shown) < 0.0005) shown = target;
      setLength(fill, shown);
      setLamps(shown * c.rpmMax);
      for (const { len, path } of glow) {
        path.style.strokeDashoffset = len - shown;
        path.style.opacity = shown > 0.002 ? '' : 0;
      }
    }
    drawG(now);
    drawCar();
    fade?.(dt);
    dials?.move(dt, still.matches);
    if (page === 'car' && !still.matches) car.move(dt, kmh);
    if (page === 'tires') drawTires();
    requestAnimationFrame(animate);
  };
  for (const { path } of glow) path.style.opacity = 0;
  on('rpm', (d, raw) => {
    target = clamp((raw ?? 0) / c.rpmMax);
    rpm.textContent = d.text;
    mode.style.display = raw === 0 ? '' : 'none';
  });

  // ---- 地図を広げたときの帯の項目 ----
  for (const [id, x, label] of [['soc', 268, '電池'], ['hybridPower', 728, 'ハイブリッド'], ['enginePower', 838, 'エンジン'], ['fuelLevel', 932, '燃料']]) {
    const value = S('text', { x, y: 463, class: 'value mid', 'font-size': 27 });
    const text = S('tspan'), unit = S('tspan', { class: 'band-unit', dx: 2 });
    value.append(text, unit);
    band.append(S('text', { x, y: 434, class: 'tiny mid' }, label), value);
    on(id, (d) => { text.textContent = d.text; unit.textContent = d.unit; });
  }

  layer = lower;
  // ---- 左側の出力（上: ハイブリッド、下: エンジン） ----
  const power = (id, x, y, max, both) => {
    const w = 235, h = 13;
    const value = S('text', { x: x + w - 38, y: y - 10, class: 'value end', 'font-size': 46 });
    const unit = S('text', { x: x + w, y: y - 10, class: 'unit end' });
    // エンジン出力の上の段は、EVマークの場所として空けておく
    add(S('text', { x, y: y - (both ? 46 : 12), class: 'caption' }, METRICS[id].label), value, unit,
      S('rect', { x, y, width: w, height: h, rx: 4, class: 'groove' }));
    const zero = both ? x + w / 2 : x;
    const span = both ? w / 2 : w;
    const pos = S('rect', { x: zero, y, width: span, height: h, class: `power ${id}` });
    const neg = S('rect', { x, y, width: span, height: h, class: 'power neg' });
    pos.style.transformOrigin = `${zero}px 0`;
    neg.style.transformOrigin = `${zero}px 0`;
    add(pos);
    if (both) {
      add(neg, S('rect', { x: zero - 1, y: y - 3, width: 2, height: h + 6, fill: '#fff' }),
        S('text', { x, y: y + 30, class: 'tiny' }, '回生・充電'), S('text', { x: x + w, y: y + 30, class: 'tiny end' }, '駆動'));
    }
    on(id, (d, raw) => {
      value.textContent = d.text;
      unit.textContent = d.unit;
      const r = Math.max(-1, Math.min(1, (raw ?? 0) / max));
      pos.style.transform = `scaleX(${Math.max(0, r)})`;
      neg.style.transform = `scaleX(${Math.max(0, -r)})`;
    });
  };
  power('hybridPower', 95, 322, c.hybridMax, true);
  power('enginePower', 95, 440, c.engineMax, false);

  // ---- Gメーター（体にかかる力の向き: 加速で下、ブレーキで上、右折で左） ----
  const GX = 794, GY = 362, GR = 76;
  const dial = S('g', { class: 'dial' });
  dial.append(S('circle', { cx: GX, cy: GY, r: GR, class: 'dial-face' }));
  for (const k of [1 / 3, 2 / 3, 1]) dial.append(S('circle', { cx: GX, cy: GY, r: GR * k, class: 'ring' }));
  dial.append(S('path', { d: `M${GX - GR},${GY}H${GX + GR}M${GX},${GY - GR}V${GY + GR}`, class: 'cross' }));
  const trail = Array.from({ length: 16 }, (_, i) => S('circle', { r: 4, class: 'trail', opacity: 0.05 + i * 0.03 }));
  const ball = S('circle', { r: 7, class: 'ball' });
  const gText = [[GX, GY - GR - 9, 'mid'], [GX, GY + GR + 27, 'mid'], [GX - GR - 10, GY + 9, 'end'], [GX + GR + 10, GY + 9, '']]
    .map(([x, y, cls]) => S('text', { x, y, class: `num ${cls}` }));
  const hint = S('text', { x: GX, y: GY + 7, class: 'small mid hint' });
  dial.append(...trail, ball, ...gText, S('text', { x: GX - GR - 40, y: GY + GR + 24, class: 'small' }, `${c.gMax}G`), hint);
  // 1回目のタップでセンサー開始、表示中のタップで 0G 合わせ
  let notice = '';
  dial.addEventListener('click', async (e) => {
    if (!g.read()) {
      if (g.state() === 'ask') { e.stopPropagation(); g.start(); }
      return;
    }
    e.stopPropagation();
    if (notice) return;
    notice = await g.calibrate((text) => { notice = text; });
    setTimeout(() => { notice = ''; }, 2000);
  });
  add(dial);
  const HINTS = { ask: 'タップでG表示', wait: '準備中…', none: 'センサーなし', denied: '許可が必要です', norecord: 'Gの記録なし' };
  const points = [];
  let trailAt = 0;
  const drawG = (now) => {
    const v = g.read();
    dial.classList.toggle('off', !v || !!notice);
    const message = notice || (v ? '' : HINTS[g.state()] ?? '');
    if (hint.textContent !== message) hint.textContent = message;
    const parts = v ? [-v.long, v.long, v.lat, -v.lat] : [];
    gText.forEach((t, i) => {
      const text = v ? Math.max(0, parts[i]).toFixed(1) : '';
      if (t.textContent !== text) t.textContent = text;
    });
    if (!v) { points.length = 0; return; }
    const size = Math.hypot(v.lat, v.long);
    const k = (GR / c.gMax) * Math.min(1, c.gMax / (size || 1));
    const at = [GX - v.lat * k, GY + v.long * k];
    ball.setAttribute('cx', at[0]);
    ball.setAttribute('cy', at[1]);
    if (now - trailAt > 130) {
      trailAt = now;
      points.push(at);
      if (points.length > trail.length) points.shift();
      trail.forEach((n, i) => {
        const p = points[i - trail.length + points.length];
        n.style.display = p ? '' : 'none';
        if (p) { n.setAttribute('cx', p[0]); n.setAttribute('cy', p[1]); }
      });
    }
  };
  for (const x of [346, 654]) add(S('rect', { x: x - 1, y: 290, width: 2, height: 180, fill: 'url(#sep)' }));

  // ---- 中央下の項目 ----
  const grid = S('g');
  c.grid.slice(0, 6).forEach((id, i) => {
    if (!METRICS[id]) return;
    const x = 360 + (i % 2) * 143, y = 366 + Math.floor(i / 2) * 42;
    const value = S('text', { x: x + 107, y, class: 'value end', 'font-size': 24 });
    const unit = S('text', { x: x + 110, y, class: 'tiny' });
    grid.append(S('text', { x, y, class: 'tiny' }, c.shortLabels[id] ?? METRICS[id].label), value, unit);
    on(id, (d) => { value.textContent = d.text; unit.textContent = d.unit; });
  });
  // ---- タイヤの空気圧（上から見た車と4輪） ----
  const tires = S('g', { class: 'tires' });
  tires.append(S('path', { d: 'M486,342Q500,334 514,342Q520,346 520,358V440Q520,456 510,458H490Q480,456 480,440V358Q480,346 486,342ZM485,374Q500,366 515,374L511,388H489ZM489,432H511L514,444H486Z', class: 'tire-car' }));
  const wheels = WHEELS.map(([id, label], i) => {
    const right = i % 2, rear = i > 1;
    const x = right ? 594 : 426, y = rear ? 432 : 362;
    const box = S('g', { role: 'img', 'aria-label': label });
    const kPa = S('text', { x, y, class: 'value end', 'font-size': 32 });
    const temp = S('text', { x, y: y + 22, class: 'tire-temp end' });
    box.append(S('rect', { x: right ? 521 : 471, y: rear ? 422 : 350, width: 8, height: 24, rx: 3, class: 'tire-wheel' }),
      kPa, S('text', { x: x + 4, y, class: 'tiny' }, 'kPa'), temp, S('text', { x: x + 4, y: y + 22, class: 'tiny' }, '°C'));
    tires.append(box);
    return { id, box, kPa, temp };
  });
  const tireHint = S('text', { x: 500, y: 407, class: 'small mid hint' });
  tires.append(tireHint);
  let tiresShown = '';
  const drawTires = () => {
    const state = tireState();
    const key = JSON.stringify(state);
    if (key === tiresShown) return;
    tiresShown = key;
    tires.classList.toggle('off', !state);
    tireHint.textContent = state ? '' : 'センサー未接続';
    for (const { id, box, kPa, temp } of wheels) {
      const t = state?.[id] ?? null;
      const bad = tireAlert(t);
      kPa.textContent = t?.kPa == null ? '--' : Math.round(t.kPa);
      temp.textContent = t?.temp == null ? '--' : Math.round(t.temp);
      box.classList.toggle('low', bad.pressure);
      box.classList.toggle('hot', bad.temp);
    }
  };

  // ---- エネルギーの流れ（上から見た車。上が前） ----
  const flowBox = S('g', { class: 'flow' });
  const wheel = (x, y) => S('rect', { x: x - 5, y: y - 13, width: 10, height: 26, rx: 3, class: 'tire-wheel' });
  // 線は、駆動のときに力が進む向きで書く
  const pipes = {
    engine: ['M455,358V381H490'],
    battery: ['M500,418V388'],
    wheels: ['M490,381H400', 'M510,381H600'],
  };
  const lines = Object.entries(pipes).map(([id, ds]) => {
    const parts = ds.flatMap((d) => ['pipe', 'stream'].map((cls) => S('path', { d, class: cls })));
    const g = S('g', { class: `line-${id}` });
    g.append(...parts);
    return [id, g];
  });
  const part = (x, y, w, h, name) => {
    const g = S('g', { class: 'flow-part' });
    g.append(S('rect', { x, y, width: w, height: h, rx: 5 }), S('text', { x: x + w / 2, y: y + h / 2 + 5, class: 'mid' }, name));
    return g;
  };
  const engineBox = part(414, 335, 82, 25, 'エンジン'), batteryBox = part(453, 415, 94, 27, '電池');
  const motor = S('circle', { cx: 500, cy: 381, r: 9, class: 'flow-motor' });
  const flowText = S('text', { x: 500, y: 463, class: 'mid flow-label' });
  flowBox.append(S('path', { d: 'M414,452V350Q414,328 440,328H560Q586,328 586,350V452', class: 'flow-body' }),
    wheel(396, 381), wheel(604, 381), wheel(396, 433), wheel(604, 433), ...lines.map(([, g]) => g), motor, engineBox, batteryBox, flowText);
  let flow = NO_FLOW;
  const seen = {};
  const drawFlow = () => {
    flow = flowOf(seen, flow);
    const state = { engine: flow.engine ? 'burn' : '', battery: { out: 'drive', in: 'regen' }[flow.battery] ?? '', wheels: flow.wheels ?? '' };
    for (const [id, g] of lines) if (g.dataset.on !== state[id]) g.dataset.on = state[id];
    engineBox.classList.toggle('lit', flow.engine);
    batteryBox.classList.toggle('lit', !!flow.battery);
    if (flowText.textContent !== flow.label) flowText.textContent = flow.label;
  };
  for (const [name, id] of Object.entries({ speed: 'speed', rpm: 'rpm', engine: 'enginePower', battery: 'hybridPower' })) {
    on(id, (_, raw) => { seen[name] = raw; if (name === 'battery') drawFlow(); }); // 電池は最後に届く
  }

  // タップで 車両情報 → 空気圧 → 地図 → 車のアイコン → エネルギーの流れ の順に切り替える（使わないものは飛ばす）。選んだものを次回も使う
  const STORE = 'zrv-center';
  const carGroup = S('g');
  carGroup.append(carBox);
  const mapGroup = S('g');
  mapGroup.append(S('text', { x: 500, y: 400, class: 'small mid hint map-hint' }, '接続すると地図を表示'));
  const pages = [['info', grid], ...(tireState ? [['tires', tires]] : []), ...(map ? [['map', mapGroup]] : []), ...(car ? [['car', carGroup]] : []), ['flow', flowBox]];
  const center = S('g', { class: pages.length > 1 ? 'center switch' : 'center' });
  center.append(S('rect', { x: 350, y: 326, width: 300, height: 154, fill: 'transparent' }), ...pages.map(([, node]) => node));
  const dots = pages.length > 1 ? pages.map((_, i) => S('circle', { cx: 500 + (i - (pages.length - 1) / 2) * 14, cy: 473, r: 3, class: 'page-dot' })) : [];
  center.append(...dots);
  let page = 'info', wide = 0;
  const showBand = (m) => { band.style.opacity = Math.max(0, m * 2 - 1); band.style.display = m > 0.5 ? '' : 'none'; };
  const mapOn = () => wide > 0 || (design ? back || behind > 0 : page === 'map');
  const showing = () => {
    svg.dataset.page = wide ? 'map' : design ? 'dials' : page;
    svg.classList.toggle('green', wide > 0.5); // 地図を広げている間は、赤い線と光を緑にする
  };
  const showPage = (next, tapped = false) => {
    page = next;
    map?.change(mapOn(), tapped);
    center.classList.toggle('on-map', page === 'map');
    showing();
    pages.forEach(([id, node], i) => {
      node.classList.toggle('away', id !== page);
      dots[i]?.classList.toggle('now', id === page);
    });
  };
  let saved;
  try { saved = localStorage.getItem(STORE); } catch { /* 保存が使えなくても切り替えはできる */ }
  showPage(pages.some(([id]) => id === saved) ? saved : 'info');
  const turnPage = (e) => {
    e.stopPropagation();
    showPage(pages[(pages.findIndex(([id]) => id === page) + 1) % pages.length][0], true);
    try { localStorage.setItem(STORE, page); } catch { /* 同上 */ }
  };
  if (pages.length > 1) center.addEventListener('click', turnPage);
  add(center);
  if (map) {
    dials = buildDials(S, on, c, evMark, levelIcon, map.weather);
    svg.append(dials.node);
    const DESIGN = 'zrv-design';
    try { design = localStorage.getItem(DESIGN) === 'dials' ? 1 : 0; } catch { /* 毎回、標準から始まる */ }
    const BACK = 'zrv-dials-map';
    try { back = localStorage.getItem(BACK) === 'on'; } catch { /* 毎回、出さない状態から */ }
    if (design && back) behind = 1;
    const wideHint = S('text', { x: 500, y: 230, class: 'small mid hint wide-hint' }, '接続すると地図を表示');
    svg.append(wideHint);
    // 2つのデザインの出し分け。o: 横にずらした量（-1〜1、右が正）
    const arrange = (o = 0) => {
      const m = wide, there = -Math.sign(o);
      const k = Math.min(svg.clientWidth / 1000, svg.clientHeight / 480) || 1, away = svg.clientWidth / k + 40; // 画面の外まで動かす距離
      const put = (node, mine) => {
        const x = (mine ? o : o + there) * away;
        node.setAttribute('transform', `translate(${x.toFixed(1)} 0)`);
        node.style.display = mine || o || (node === standard && m) ? '' : 'none';
      };
      put(standard, !design);
      put(dials.node, !!design);
      if (design && m) standard.setAttribute('transform', 'translate(0 0)');
      // 円のデザインから地図を広げるときは、帯の項目がその場に現れる
      core.style.opacity = design && m ? Math.max(0, m * 2 - 1) : '';
      for (const g of [upper, lower]) g.style.display = design && m ? 'none' : '';
      dials.node.style.opacity = m ? Math.max(0, 1 - m * 1.6) : '';
      if (m === 1) dials.node.style.display = 'none';
      map.box.style.transform = o && !m ? `translateX(${(o * away * k).toFixed(1)}px)` : '';
      if (behind) { // 背景の地図は動かさず、円のデザインから離れるほど薄くする
        map.box.style.transform = '';
        map.box.style.opacity = Math.max(m, behind * (1 - Math.min(1, Math.abs(o) * 1.5)));
      } else map.box.style.opacity = m || '';
      wideHint.style.opacity = Math.max(m, behind);
      map.scene?.((design ? 1 - Math.abs(o) : Math.abs(o)) * (1 - m) * (1 - behind)); // 円のデザインの背景の景色
    };
    const swap = () => {
      design = design ? 0 : 1;
      behind = 0; // 円のデザインに来たときは、fade が背景の地図を出す
      try { localStorage.setItem(DESIGN, design ? 'dials' : 'standard'); } catch { /* 今回だけ使う */ }
      dials.over(0);
      place();
      arrange();
      showing();
      map.change(mapOn(), false);
    };
    fade = (dt) => {
      const goal = design && back ? 1 : 0;
      if (behind === goal) return;
      const was = behind, next = behind + (goal - behind) * (1 - Math.exp(-dt / 90));
      behind = still.matches || Math.abs(goal - next) < 0.004 ? goal : next;
      dials.over(behind, low);
      if (!was || !behind) { place(); map.change(mapOn(), false); }
      arrange();
    };
    // 円のデザインで、円のないところをタップすると、背景の地図を出す・消す
    svg.parentElement.addEventListener('click', (e) => {
      if (!design || wide) return;
      const r = svg.getBoundingClientRect(), k = Math.min(r.width / 1000, r.height / 480);
      if (onDial((e.clientX - r.left - r.width / 2) / k + 500, (e.clientY - r.top - r.height / 2) / k + 240, behind, low)) return;
      back = !back;
      try { localStorage.setItem(BACK, back ? 'on' : 'off'); } catch { /* 今回だけ使う */ }
      if (back) map.change(true, true);
    });
    // 地図はSVGの中に置けないので、中央下の枠か、画面全体に合わせて下に敷く
    map.box.addEventListener('click', (e) => {
      if (design && !wide) return; // 背景の地図。タップは、上の処理に任せる
      if (!wide) turnPage(e);
      else if (wide === 1 && onBand(map.box, e.clientX, e.clientY)) go(0); // 下の帯のタップでも、メーターへ戻る
    });
    const place = () => {
      map.box.classList.toggle('wide', wide > 0 || behind > 0);
      map.box.classList.toggle('behind', behind > 0 && wide < 0.5); // 地図の操作のボタンは、全面地図に広げたときだけ出す
      const w = svg.clientWidth, h = svg.clientHeight, k = Math.min(w / 1000, h / 480);
      if (k) dials.fit((480 - h / k) / 2);
      const css = { left: (w - 1000 * k) / 2 + 352 * k, top: (h - 480 * k) / 2 + 322 * k, width: 296 * k, height: 144 * k };
      if (wide || behind) {
        // 画面いっぱいに広げるのはcssに任せる。iPhoneでは、回した直後の innerWidth などが前の向きのままのことがある
        for (const name of Object.keys(css)) css[name] = null;
        map.box.style.setProperty('--band', `${(map.box.getBoundingClientRect().bottom - svg.getBoundingClientRect().top - (h - 480 * k) / 2 - BAND * k) * (behind ? wide : 1)}px`);
        map.box.style.setProperty('--dome', `${36 * k}px`); // 中央の、速度の盛り上がり
        if (behind && k) { // 円は、地図の下の端にある1行の権利の表記に、影がかからないところまで下げる
          low = lowFor((map.box.getBoundingClientRect().bottom - CREDIT_LINE - svg.getBoundingClientRect().top - h / 2) / k + 240);
          dials.over(behind, low);
        }
      } else map.box.style.setProperty('--band', '0px');
      for (const [name, v] of Object.entries(css)) map.box.style[name] = v == null ? '' : `${v}px`;
    };
    const resized = new ResizeObserver(place);
    for (const node of [svg, map.box]) resized.observe(node);
    const squeeze = (m) => {
      const turned = (wide > 0) !== (m > 0);
      wide = m;
      showing();
      for (const f of squeezes) f(m);
      arrange();
      const gone = m ? Math.max(0, 1 - m * 1.6) : '';
      for (const g of [upper, lower]) { g.style.opacity = gone; g.style.visibility = gone === 0 ? 'hidden' : ''; }
      upper.setAttribute('transform', `translate(0 ${100 * m})`);
      showBand(m);
      lower.classList.toggle('covered', m > 0);
      if (turned || behind) place();
      if (turned) map.change(mapOn(), false);
    };
    const go = slide(svg.parentElement, { get: () => wide, set: squeeze, range: () => svg.clientHeight * 0.35, still, store: 'zrv-map-wide', opened: () => map.change(true, true), skip: map.skip,
      side: { set: arrange, done: swap, range: () => svg.clientWidth } });
    dials.over(behind, low);
    place();
    arrange();
    showing();
    map.change(mapOn(), false);
  }

  // ---- 左右のバッテリー残量計・燃料計 ----
  const side = (id, flip, top, bottom, from, to, warn, mark) => {
    const X = (x) => (flip ? 1000 - x : x);
    const d = `M${X(58)},456Q${X(42)},456 ${X(38)},440L${X(12)},282`;
    const line = gaugeLine(d, 'side-fill');
    add(S('path', { d, class: 'side-track' }), line,
      S('text', { x: X(34), y: 290, class: 'num mid' }, top), S('text', { x: X(68), y: 440, class: 'num mid' }, bottom),
      mark);
    on(id, (_, raw) => {
      setLength(line, raw == null ? 0 : (raw - from) / (to - from));
      line.classList.toggle('warn', raw != null && warn(raw));
    });
  };
  side('soc', false, 'F', 'E', 0, 100, () => false, levelIcon('soc', 50, 347));
  side('fuelLevel', true, 'F', 'E', 0, 100, (v) => v <= 12, levelIcon('fuelLevel', 951.75, 346.4));
  if (!wide) { for (const f of squeezes) f(0); showBand(0); }
  requestAnimationFrame(animate);
  return updates;
}
