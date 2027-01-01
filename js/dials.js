// 横画面のもう1つのデザイン（2つの円）。左: 外側がエンジン回転数、内側がシステム出力の割合。右: 外側が車速、内側が電池と燃料
import { buildCar } from './car.js';
import { RANGE_NAMES } from './pids.js';
import { WEATHER_ICONS, WEATHER_NAMES } from './weather.js';

const Y = 236, LEFT = 226, RIGHT = 774, OUT = 192, IN = 90, HUB = 106, SWEEP = 135; // HUB: 針が消えきるところ。真上から左右に135度ずつ
const CORE = 52; // 左の内側の円の、白い針が消えきるところ。中の数字に重ねない
const TOP_ROW = Y - 15, LOW_ROW = Y + 23; // 内側の円の中の、上と下の段の数字の高さ。左右で揃える
const CHARGE = -40; // 内側の円の、充電側の端（%）
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

// 地図を背景にしたときの円。大きさの倍率と、中心の移り先。端は画面の余白に少しはみ出す
const SMALL = 0.8, SIDES = [[LEFT, 150], [RIGHT, 850]], LOW = 285;
const CAST = 46, CAST_DOWN = 9; // 大きい円が背景に落とす影の、広がりと下へのずれ
// 円の影の下の端を y に合わせるときの、中心の高さ
export const lowFor = (y) => y - (OUT + 13 + CAST + CAST_DOWN) * SMALL;
const mix = (a, b, m) => a + (b - a) * m;
// 点 (x, y) が、どちらかの円の上か。m: 地図を背景にした度合い（0〜1）、low: そのときの円の中心の高さ
export const onDial = (x, y, m, low = LOW) => SIDES.some(([from, to]) => Math.hypot(x - mix(from, to, m), y - mix(Y, low, m)) < (OUT + 20) * mix(1, SMALL, m));

// 割合 t（0〜1）の、真上からの角度（度、右回り）
export const angle = (t) => (clamp(t) * 2 - 1) * SWEEP;
// システム出力（kW）の割合（%）。エンジンと電池の合計。停車中は、発電していても走る力ではないので0
export const share = (kW, kmh, max) => (kW == null ? null : kmh === 0 ? 0 : clamp((kW / max) * 100, -100, 100));

// 時刻の表記。24時間で、時の頭に0を付けない（9:05）
export const clockText = (d) => `${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`;

const scale = (p) => (p - CHARGE) / (100 - CHARGE); // 内側の円での、割合（%）の位置
const at = (cx, r, t) => { const a = (angle(t) * Math.PI) / 180; return [cx + r * Math.sin(a), Y - r * Math.cos(a)]; };
const arc = (cx, r, from, to) => {
  const f = (p) => p.map((n) => n.toFixed(1)).join(',');
  return `M${f(at(cx, r, from))}A${r},${r} 0 ${Math.abs(to - from) * 2 * SWEEP > 180 ? 1 : 0} ${to > from ? 1 : 0} ${f(at(cx, r, to))}`;
};

const CAR = 0.112, CAR_Y = 408; // 自車の大きさと、タイヤの下の高さ
const WORD_GAP = 0.045; // CHARGE・POWER の文字を、弧の端から離す量（弧全体に対する割合）
const TAILS = 26, TAIL = 0.42; // 針の後ろに残る光の、重ねる数と長さ（目盛り全体に対する割合）
const SWEEP_MS = 650, LOST_MS = 3000; // 接続したときに針を振り切る時間、つなぎ直しとみなす途切れの長さ

const DEFS = (S) => {
  const defs = S('defs');
  const gradient = (tag, id, attrs, stops) => {
    const g = S(tag, { id, gradientUnits: 'userSpaceOnUse', ...attrs });
    for (const [offset, color, opacity = 1] of stops) g.append(S('stop', { offset, 'stop-color': color, 'stop-opacity': opacity }));
    defs.append(g);
  };
  for (const [id, cx, color] of [['dials-bed-l', LEFT, '#1d5fae'], ['dials-bed-r', RIGHT, '#1d5fae'], ['dials-bed-hot', LEFT, '#d2261a']]) {
    gradient('radialGradient', id, { cx, cy: Y, r: OUT }, [[0.62, color, 0], [0.85, color, 0.16], [1, color, 0.6]]);
  }
  gradient('linearGradient', 'dials-metal', { x1: 0, x2: 0, y1: Y - OUT - 12, y2: Y + OUT * 0.75 }, [[0, '#ffffff'], [0.3, '#8d9bad'], [0.62, '#4b5766'], [1, '#4b5766', 0]]);
  gradient('linearGradient', 'dials-power', { x1: LEFT - IN, x2: LEFT + IN, y1: 0, y2: 0 }, [[0, '#1565ff'], [0.55, '#27b4ff'], [1, '#c9f4ff']]);
  gradient('linearGradient', 'dials-hand', { x1: 0, x2: 0, y1: Y - OUT, y2: Y - HUB }, [[0, '#ffe629'], [0.4, '#ffe629'], [0.7, '#ffe629', 0.45], [1, '#ffe629', 0]]);
  gradient('linearGradient', 'dials-hand-shade', { x1: 0, x2: 0, y1: Y - OUT, y2: Y - HUB }, [[0, '#000000', 0.6], [0.4, '#000000', 0.6], [1, '#000000', 0]]);
  for (const [id, color] of [['dials-pointer', '#ffffff'], ['dials-pointer-shade', '#000000']]) gradient('linearGradient', id, { x1: 0, x2: 0, y1: Y - IN, y2: Y - CORE }, [[0, color], [0.45, color], [1, color, 0]]);
  // 陰影。光は上から当たっている想定。文字盤はくぼみ、枠と内側の円は盛り上がって見せる
  const across = (r) => ({ x1: 0, x2: 0, y1: Y - r, y2: Y + r });
  gradient('linearGradient', 'dials-bezel', across(OUT + 13), [[0, '#77849a'], [0.22, '#2b3440'], [0.6, '#10141a'], [0.88, '#1d242e'], [1, '#48546a']]);
  gradient('linearGradient', 'dials-face', across(OUT + 6), [[0, '#040507'], [0.45, '#0b0f15'], [1, '#222b38']]);
  gradient('linearGradient', 'dials-boss', across(IN + 11), [[0, '#2a3442'], [0.35, '#131922'], [1, '#050608']]);
  gradient('linearGradient', 'dials-boss-edge', across(IN + 12), [[0, '#b9c7da', 0.9], [0.4, '#4b5766', 0.6], [1, '#10141a', 0.9]]);
  for (const [id, cx] of [['l', LEFT], ['r', RIGHT]]) {
    gradient('radialGradient', `dials-cast-${id}`, { cx, cy: Y + CAST_DOWN, r: OUT + 13 + CAST }, [[(OUT + 13 - CAST_DOWN) / (OUT + 13 + CAST), '#000000', 0.78], [0.87, '#000000', 0.5], [0.94, '#000000', 0.18], [1, '#000000', 0]]);
    gradient('radialGradient', `dials-drop-${id}`, { cx, cy: Y + 11, r: IN + 48 }, [[0.7, '#000000', 0.85], [0.82, '#000000', 0.45], [1, '#000000', 0]]);
    // ゲージの帯の丸み。帯の真ん中より少し外を明るく、両端を暗く
    for (const [name, r] of [['out', OUT], ['in', IN]]) {
      const s = (d) => (r + d) / (r + 6);
      gradient('radialGradient', `dials-tube-${name}-${id}`, { cx, cy: Y, r: r + 6 }, [[s(-6), '#000000', 0.6], [s(-2.5), '#000000', 0.12], [s(1.5), '#ffffff', 0.26], [s(3.5), '#000000', 0.05], [1, '#000000', 0.5]]);
    }
  }
  // 内側の円の文字を載せる線。純正メーターと同じく、弧の両端で向かい合い、文字の上が円の中心を向く
  for (const [id, from, to] of [['dials-charge-line', 0.5, WORD_GAP], ['dials-power-line', 1 - WORD_GAP, 0.5]]) {
    defs.append(S('path', { id, d: arc(LEFT, IN - 12, from, to) }));
  }
  return defs;
};

// S: SVGの要素を作る関数、on: 値が届いたときの登録、c: 設定、evMark: EVマークを作る関数、levelIcon: 電池と給油機の絵を作る関数、weather: () => 今の気温と天気か null。{ node, move(dt, jump), fit(y), over(m, low), lamps(点灯中のランプ) } を返す
export function buildDials(S, on, c, evMark, levelIcon, weather) {
  const node = S('g', { class: 'dials' }), left = S('g', { class: 'dials-left' });
  let into = node;
  const add = (...nodes) => into.append(...nodes);
  const line = (d, cls) => S('path', { d, class: `meterline ${cls}`, pathLength: 1 });
  const length = (path, f) => { path.style.strokeDashoffset = 1 - clamp(f); };
  const spoke = (cx, r1, r2, t, cls) => { const [x1, y1] = at(cx, r1, t), [x2, y2] = at(cx, r2, t); add(S('line', { x1, y1, x2, y2, class: cls })); };
  const text = (x, y, cls, value, attrs) => { const n = S('text', { x, y, class: cls, ...attrs }, value); add(n); return n; };

  const side = (cx) => (cx === LEFT ? 'l' : 'r');
  const tube = (cx, r, name, from = 0, to = 1) => add(S('path', { d: arc(cx, r, from, to), class: 'dials-tube', stroke: `url(#dials-tube-${name}-${side(cx)})` }));
  const solids = []; // 陰影の面。地図を背景にしたときは薄くして、地図を透かす
  const solid = (r, cx, y, attrs) => { const n = S('circle', { cx, cy: y, r, ...attrs }); solids.push(n); add(n); };

  // 外側の円（回転数と車速で共用）。{ draw(割合) } を返す
  const gauge = (cx, bed, { marks, minor, names, red = 2, far, small }) => {
    solid(OUT + 6, cx, Y, { fill: 'url(#dials-face)' });
    add(S('circle', { cx, cy: Y, r: OUT + 9.5, class: 'dials-bezel' }));
    add(S('path', { d: arc(cx, OUT - 34, 0, 1), class: 'dials-bed', stroke: `url(#${bed})` }));
    if (red < 1) add(S('path', { d: arc(cx, OUT - 34, 0, 1), class: 'dials-bed dials-bed-hot', stroke: 'url(#dials-bed-hot)' }));
    add(S('path', { d: arc(cx, OUT + 11, 0, 1), class: 'dials-rim' }), S('path', { d: arc(cx, OUT, 0, 1), class: 'dials-track' }));
    if (red < 1) add(S('path', { d: arc(cx, OUT, red, 1), class: 'dials-red' }));
    const base = line(arc(cx, OUT, 0, 1), 'dials-base');
    const tails = Array.from({ length: TAILS }, (_, i) => TAIL * ((i + 1) / TAILS) ** 1.3).map((len) => {
      const path = S('path', { d: arc(cx, OUT, 0, 1), class: 'dials-tail', pathLength: 1 });
      path.style.strokeDasharray = `${len} 2`;
      return { len, path };
    });
    add(base, ...tails.map((g) => g.path));
    tube(cx, OUT, 'out');
    // 内側の円の台。影を落として、文字盤から浮かせる
    solid(IN + 48, cx, Y + 11, { fill: `url(#dials-drop-${side(cx)})` });
    solid(IN + 11, cx, Y, { fill: 'url(#dials-boss)' });
    add(S('circle', { cx, cy: Y, r: IN + 11, class: 'dials-boss-edge' }));
    const count = marks * minor;
    for (let i = 0; i <= count; i++) {
      const t = i / count, big = i % minor === 0;
      spoke(cx, OUT - 11, OUT - (big ? 26 : 17), t, `tick${big ? ' major' : ''}${t >= red ? ' hot' : ''}`);
    }
    const labels = names.map((name, i) => {
      const t = i / marks, [x, y] = at(cx, OUT - far, t);
      return { t, n: text(x, y + 9, `mid dials-num${t >= red ? ' hot' : ''}${small ? ' small-num' : ''}`, name), lit: null };
    });
    // 針。同じ細さのまま、内側の円に近づくと消えていく。光は、太さの違う薄い形を重ねる
    const needle = S('g'), shadow = S('g'); // shadow: 針が文字盤に落とす影。いつも下へずれる
    const blade = (wide, cls) => S('path', { d: `M${cx - wide},${Y - HUB}V${Y - OUT + 3}H${cx + wide}V${Y - HUB}Z`, class: cls });
    needle.append(...[6.5, 5.5, 4.5, 3.6, 2.7].map((w) => blade(w, 'dials-halo')), blade(1.7, 'dials-needle'));
    shadow.append(blade(4, 'dials-hand-shade'), blade(2.4, 'dials-hand-shade'));
    add(shadow, needle);
    return (t) => {
      length(base, t);
      for (const { len, path } of tails) { path.style.strokeDashoffset = len - t; path.style.opacity = t > 0.003 ? '' : 0; }
      const turn = `rotate(${angle(t).toFixed(2)} ${cx} ${Y})`;
      needle.setAttribute('transform', turn);
      shadow.setAttribute('transform', `translate(2 7) ${turn}`);
      for (const l of labels) { // 針が通り過ぎた数字を明るくする
        const lit = t >= l.t - 0.012;
        if (lit !== l.lit) l.n.classList.toggle('lit', l.lit = lit);
      }
    };
  };

  const sides = SIDES.map(() => S('g', { class: 'dials-side' })), [leftSide, rightSide] = sides;
  // 大きい円の外側に落ちる影。円の中は、半透明の円が二重に暗くならないように抜く
  SIDES.forEach(([cx], i) => {
    const hoop = (r, y) => `M${cx - r},${y}a${r},${r} 0 1 0 ${r * 2},0a${r},${r} 0 1 0 ${-r * 2},0Z`;
    sides[i].append(S('path', { d: hoop(OUT + 13 + CAST, Y + CAST_DOWN) + hoop(OUT + 13, Y), 'fill-rule': 'evenodd', class: 'dials-cast', style: `fill:url(#dials-cast-${i ? 'r' : 'l'})` }));
  });
  // 地図を背景にしたときに、円の下に敷く半透明の黒
  const plates = SIDES.map(([cx], i) => { const n = S('circle', { cx, cy: Y, r: OUT + 13, class: 'dials-plate' }); sides[i].append(n); return n; });
  leftSide.append(left);
  // 2つの円の間に置く自車。道と地平線は、背景（js/scenery.js）が描く
  const carBox = S('svg', { x: 500 - 968 * CAR, y: CAR_Y - 968 * CAR, width: 1936 * CAR, height: 1020 * CAR }), car = c.showCar ? buildCar(carBox, false) : null;
  carBox.setAttribute('aria-hidden', 'true');
  node.append(DEFS(S), ...(car ? [carBox] : []), ...sides);

  // ---- 左の外側: エンジン回転数 ----
  into = left;
  const { max: rpmMax, redFrom } = c.dialsRpm, red = redFrom / rpmMax, steps = rpmMax / 1000;
  const drawRpm = gauge(LEFT, 'dials-bed-l', { marks: steps, minor: 5, red, names: Array.from({ length: steps + 1 }, (_, i) => i), far: 43 });
  text(LEFT, Y + 158, 'tiny mid', '×1000 rpm');

  // ---- 左の内側: システム出力。4%ごとに区切る ----
  into = leftSide;
  const zero = scale(0);
  const drive = line(arc(LEFT, IN, zero, 1), 'dials-drive'), charge = line(arc(LEFT, IN, zero, 0), 'dials-charge');
  add(S('path', { d: arc(LEFT, IN + 11, 0, 1), class: 'dials-rim thin' }), S('path', { d: arc(LEFT, IN, zero, 1), class: 'dials-track' }), S('path', { d: arc(LEFT, IN, 0, zero), class: 'dials-charge-track' }), charge, drive);
  for (let p = CHARGE + 4; p < 100; p += 4) spoke(LEFT, IN - 7, IN + 7, scale(p), 'dials-gap');
  tube(LEFT, IN, 'in');
  for (const [p, r, past] of [[0, IN - 21, 0], [50, IN - 22, 0], [100, IN - 1, 0.037]]) { // 100 は、弧の終わりの先に置いて、中を広く使う
    spoke(LEFT, IN + 8, IN - 12, scale(p), 'tick major');
    const a = ((scale(p) + past) * 2 - 1) * SWEEP * Math.PI / 180, x = LEFT + r * Math.sin(a), y = Y - r * Math.cos(a);
    text(x, y + 4, 'mid dials-mark', p);
  }
  // 弧に沿わせた文字
  for (const [id, word, startOffset] of [['dials-charge-line', 'CHARGE', '100%'], ['dials-power-line', 'POWER', '0%']]) {
    const n = text(null, null, `dials-word ${id}`, null);
    n.append(S('textPath', { href: `#${id}`, startOffset }, word));
  }

  // 白い針。円の中の数字に近づくと消えていく
  const pointerShade = S('g'), pointer = S('g');
  for (const w of [3, 1.8]) pointerShade.append(S('rect', { x: LEFT - w, y: Y - IN - 5, width: w * 2, height: IN + 5 - CORE, class: 'dials-pointer-shade' }));
  for (const [w, cls] of [[3.4, 'dials-pointer-halo'], [2.3, 'dials-pointer-halo'], [1.2, 'dials-pointer']]) {
    pointer.append(S('rect', { x: LEFT - w, y: Y - IN - 7, width: w * 2, height: IN + 7 - CORE, class: cls }));
  }
  add(pointerShade, pointer);

  // ---- 右の外側: 車速 ----
  into = rightSide;
  const marks = c.speedMax / 20;
  const drawSpeed = gauge(RIGHT, 'dials-bed-r', { marks, minor: 4, names: Array.from({ length: marks + 1 }, (_, i) => i * 20), far: 54, small: true });
  text(RIGHT, Y + 158, 'tiny mid', 'km/h');

  // ---- 右の内側: 電池（左半分）と燃料（右半分）。どちらも下から上へ増える ----
  add(S('path', { d: arc(RIGHT, IN + 11, 0, 1), class: 'dials-rim thin' }));
  const ROW = TOP_ROW - 9; // 電池と給油機の絵の高さ。航続可能距離と並べる
  for (const [id, side, low, empty, full] of [['soc', -1, -1, '0', '100'], ['fuelLevel', 1, 12, 'E', 'F']]) {
    const from = side < 0 ? 0 : 1, to = 0.5 + side * 0.02, d = arc(RIGHT, IN, from, to);
    const level = line(d, `dials-level ${id}`);
    add(S('path', { d, class: 'dials-track' }), level);
    tube(RIGHT, IN, 'in', from, to); // 左右はつなげない
    for (const k of [0.25, 0.5, 0.75]) spoke(RIGHT, IN - 7, IN + 7, from + (to - from) * k, 'dials-gap');
    // 両端の文字。上の端は左右の文字が近いので、少し外へ離す
    for (const [name, t] of [[empty, from], [full, 0.5 + side * 0.043]]) {
      const [x, y] = at(RIGHT, IN - 19, t);
      text(x, y + 4, 'mid dials-mark', name);
    }
    const mark = levelIcon(id, RIGHT + side * (IN - 23.5), ROW, 0.45); // 弧のすぐ内側。航続可能距離と一列に並べる
    add(mark);
    on(id, (_, raw) => {
      length(level, (raw ?? 0) / 100);
      level.classList.toggle('warn', raw != null && raw <= low);
      mark.classList.toggle('off', raw == null); // 読めないときは薄くして、残量0と見分ける
    });
  }

  // ---- 航続可能距離（右の円の真ん中）。矢印の先は、燃料の弧の給油機の絵 ----
  const reach = S('g', { role: 'img' }), reachText = S('text', { x: RIGHT + 26, y: TOP_ROW, class: 'end dials-reach' }), reachKm = S('tspan', {}, '--');
  reachText.append(reachKm, S('tspan', { dx: 3, class: 'dials-reach-unit' }, 'km'));
  reach.append(reachText, ...[33, 42].map((x) => S('path', { d: `M${RIGHT + x},${ROW - 5}l8,5l-8,5Z`, class: 'dials-reach-arrow' })));
  add(reach);
  on('reach', (_, raw) => {
    reachKm.textContent = raw ?? '--';
    reach.setAttribute('aria-label', `航続可能距離 ${raw ?? '不明'}${raw == null ? '' : 'km'}`);
  });

  // ---- 今回の走行の値。右: 航続可能距離の下にエンジンだけの燃費、左: 小さい円の真ん中にEV比率とシステム燃費 ----
  const fact = (id, x, y, label, unit) => {
    const box = S('g', { role: 'img' }), n = S('text', { x, y, class: 'mid dials-fact' }), value = S('tspan', {}, '--');
    n.append(value, S('tspan', { dx: 2, class: 'dials-reach-unit' }, unit));
    box.append(n, S('text', { x, y: y + 14, class: 'mid dials-fact-name' }, label));
    add(box);
    on(id, (d, raw) => {
      value.textContent = d.text;
      box.setAttribute('aria-label', `${label} ${raw == null ? '不明' : `${d.text}${unit}`}`);
    });
  };
  fact('engineEconomy', RIGHT, LOW_ROW, 'エンジン燃費', 'km/L');
  into = leftSide;
  fact('systemEconomy', LEFT, LOW_ROW, 'システム燃費', 'km/L');
  fact('evShare', LEFT, TOP_ROW, 'EV比率', '%');
  into = rightSide;

  // ---- EVマーク（左の内側の弧が切れているところ）と、今のシフトレンジ（右の km/h の上） ----
  const ev = evMark();
  ev.setAttribute('transform', `translate(${LEFT - 30} ${Y + 53}) scale(.06)`);
  leftSide.append(ev);
  const range = text(RIGHT, Y + 133, 'mid dials-range', null, { role: 'img' });
  on('shiftRange', (_, raw) => {
    range.textContent = RANGE_NAMES[raw] ?? '';
    range.setAttribute('aria-label', `シフトレンジ ${RANGE_NAMES[raw] ?? '不明'}`);
  });

  // ---- 総走行距離（下の真ん中） ----
  const odo = S('g', { class: 'dials-free' });
  const odoText = S('text', { x: 500, y: 436, class: 'mid dials-odo' }), odoKm = S('tspan', { dx: 7 }, '--');
  odoText.append(S('tspan', { class: 'dials-odo-word' }, 'ODO'), odoKm, S('tspan', { dx: 5, class: 'dials-odo-word' }, 'km'));
  odo.append(odoText);
  node.append(odo);
  on('odometer', (_, raw) => { odoKm.textContent = raw == null ? '--' : raw.toLocaleString('en-US'); });

  // ---- 時刻（上の真ん中。iPhoneのステータスバーと同じ書き方） ----
  const top = S('g', { class: 'dials-free' }), sky = S('g', { role: 'img' }), picture = S('g', { transform: 'translate(497 15) scale(1.02)' }), pictureEdge = S('g', { class: 'dials-sky-edge' }), pictureBody = S('g');
  const clock = S('text', { x: 500, y: 35, class: 'mid dials-clock' }), temp = S('text', { x: 527, y: 35, class: 'dials-clock' });
  const credit = S('g', { class: 'dials-credit' }), source = S('text', { x: 500, y: 60, class: 'mid' });
  picture.append(pictureEdge, pictureBody);
  credit.append(source);
  sky.append(picture, temp, credit);
  sky.style.display = 'none';
  top.append(clock, sky);
  node.append(top);
  let shown = null;
  // 時刻の右に、天気の絵と気温。あるときは、時刻を左に寄せて全体を真ん中に見せる
  const showSky = (w) => {
    if (w === shown) return;
    shown = w;
    sky.style.display = w ? '' : 'none';
    clock.setAttribute('x', w ? 485 : 500);
    clock.classList.toggle('mid', !w);
    clock.classList.toggle('end', !!w);
    if (!w) return;
    for (const g of [pictureEdge, pictureBody]) g.replaceChildren(...(WEATHER_ICONS[w.kind] ?? []).map(([tag, attrs]) => S(tag, attrs)));
    temp.setAttribute('x', w.kind ? 527 : 500);
    temp.textContent = `${Math.round(w.temp) || 0}°C`; // -0 を 0 にする
    source.textContent = w.credit;
    sky.setAttribute('aria-label', `${WEATHER_NAMES[w.kind] ?? ''} ${temp.textContent}`);
  };
  let minute = null;
  const tellTime = () => {
    const m = Math.floor(Date.now() / 60000);
    if (m !== minute) clock.textContent = clockText(new Date((minute = m) * 60000));
  };

  // 受信の間を補って、なめらかに動かす
  let kmh = null, lostAt = -Infinity, sweep = 0;
  const ease = (draw) => ({ goal: 0, now: NaN, draw });
  const hands = {
    rpm: ease((t) => { drawRpm(t); left.classList.toggle('hot', t >= red); }),
    speed: ease(drawSpeed),
    share: ease((p) => { length(drive, p / 100); length(charge, p / CHARGE); const turn = `rotate(${angle(scale(p)).toFixed(2)} ${LEFT} ${Y})`; pointer.setAttribute('transform', turn); pointerShade.setAttribute('transform', `translate(1.5 5) ${turn}`); }),
  };
  on('speed', (_, raw) => {
    const now = performance.now();
    if (raw == null) { if (kmh != null) lostAt = now; } else {
      // 停車中につながったときだけ、針を一度振り切って見せる。走行中は、うその値になるのでしない
      if (kmh == null && raw === 0 && now - lostAt > LOST_MS) sweep = SWEEP_MS;
      if (raw > 0) sweep = 0;
    }
    kmh = raw;
    hands.speed.goal = clamp((raw ?? 0) / c.speedMax);
  });
  on('rpm', (_, raw) => {
    hands.rpm.goal = clamp((raw ?? 0) / rpmMax);
    ev.style.display = raw === 0 ? '' : 'none';
  });
  on('totalPower', (_, raw) => {
    const p = share(raw, kmh, c.systemMax);
    hands.share.goal = p ?? 0;
  });
  const move = (dt, jump) => {
    if (node.style.display === 'none') return; // 見えていない間は描かない
    tellTime();
    if (weather) showSky(weather());
    sweep = jump ? 0 : Math.max(0, sweep - dt);
    for (const h of Object.values(hands)) {
      const goal = sweep && h !== hands.share ? 1 : h.goal;
      if (h.now === goal) continue;
      const next = h.now + (goal - h.now) * (1 - Math.exp(-dt / (sweep ? 160 : 110)));
      h.now = jump || !(Math.abs(goal - next) > 0.0005) ? goal : next;
      h.draw(h.now);
    }
  };
  // 画面の上端に時刻を合わせる。y: 上端の位置（縦に余りがあると負になる）
  const fit = (y) => top.setAttribute('transform', `translate(0 ${y.toFixed(1)})`);
  // 地図を背景にする度合い（0〜1）。円は小さくなって左右の端へ寄って low の高さまで下がり、下に半透明の黒を敷く
  const over = (m, low = LOW) => {
    SIDES.forEach(([from, to], i) => {
      const k = mix(1, SMALL, m);
      sides[i].setAttribute('transform', `translate(${(mix(from, to, m) - from * k).toFixed(1)} ${(mix(Y, low, m) - Y * k).toFixed(1)}) scale(${k.toFixed(3)})`);
    });
    carBox.style.opacity = 1 - m;
    carBox.style.display = m === 1 ? 'none' : ''; // 地図の上には出さない
    for (const n of plates) n.style.opacity = m;
    for (const n of solids) n.style.opacity = mix(1, 0.4, m);
    odo.setAttribute('transform', `translate(0 ${((low + (OUT + 13 + CAST + CAST_DOWN) * SMALL - 437) * m).toFixed(1)})`); // 権利の表記のすぐ上
    node.classList.toggle('over-map', m > 0.5);
  };
  over(0);
  return { node, move, fit, over, lamps: (on) => car?.set(on) };
}
