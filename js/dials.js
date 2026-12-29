// 横画面のもう1つのデザイン（2つの円）。左: 外側がエンジン回転数、内側がシステム出力の割合。右: 車速の針
import { RANGE_NAMES } from './pids.js';

const Y = 236, LEFT = 226, RIGHT = 774, OUT = 192, IN = 112, SWEEP = 135; // 真上から左右に135度ずつ
const CHARGE = -40; // 内側の円の、充電側の端（%）
const clamp = (x, a = 0, b = 1) => Math.max(a, Math.min(b, x));

// 割合 t（0〜1）の、真上からの角度（度、右回り）
export const angle = (t) => (clamp(t) * 2 - 1) * SWEEP;
// システム出力（kW）の割合（%）。エンジンと電池の合計。停車中は、発電していても走る力ではないので0
export const share = (kW, kmh, max) => (kW == null ? null : kmh === 0 ? 0 : clamp((kW / max) * 100, -100, 100));

const at = (cx, r, t) => { const a = (angle(t) * Math.PI) / 180; return [cx + r * Math.sin(a), Y - r * Math.cos(a)]; };
const arc = (cx, r, from, to) => {
  const f = (p) => p.map((n) => n.toFixed(1)).join(',');
  return `M${f(at(cx, r, from))}A${r},${r} 0 ${Math.abs(to - from) * 2 * SWEEP > 180 ? 1 : 0} ${to > from ? 1 : 0} ${f(at(cx, r, to))}`;
};

// S: SVGの要素を作る関数、on: 値が届いたときの登録、c: 設定、evMark: EVマークを作る関数。{ node, move(dt) } を返す
export function buildDials(S, on, c, evMark) {
  const node = S('g', { class: 'dials' });
  const add = (...nodes) => node.append(...nodes);
  const line = (d, cls) => S('path', { d, class: `meterline ${cls}`, pathLength: 1 });
  const length = (path, f) => { path.style.strokeDashoffset = 1 - clamp(f); };
  const ticks = (cx, r, count, major, long, hot = 2) => {
    for (let i = 0; i <= count; i++) {
      const t = i / count, big = i % major === 0;
      const [x1, y1] = at(cx, r, t), [x2, y2] = at(cx, r - (big ? long : long / 2), t);
      add(S('line', { x1, y1, x2, y2, class: `tick${big ? ' major' : ''}${t >= hot ? ' hot' : ''}` }));
    }
  };
  const label = (cx, r, t, text, cls, drop) => { const [x, y] = at(cx, r, t); add(S('text', { x, y: y + drop, class: `mid ${cls}` }, text)); };
  // ふちの線。目盛りのある範囲だけに引く
  for (const [cx, r] of [[LEFT, OUT], [RIGHT, OUT], [LEFT, IN]]) add(S('path', { d: arc(cx, r + 10, 0, 1), class: 'dials-rim' }));
  // 針。中心から from〜to の範囲に描く
  const hand = (cx, from, to, wide) => S('path', { d: `M${cx - wide},${Y - from}L${cx - 1.5},${Y - to}H${cx + 1.5}L${cx + wide},${Y - from}Z`, class: 'dials-needle' });
  const turn = (needle, cx, t) => needle.setAttribute('transform', `rotate(${angle(t).toFixed(2)} ${cx} ${Y})`);

  // ---- 左の外側: エンジン回転数 ----
  const { max: rpmMax, redFrom } = c.dialsRpm, red = redFrom / rpmMax, steps = rpmMax / 1000;
  const rpmLine = line(arc(LEFT, OUT, 0, 1), 'dials-rpm');
  add(S('path', { d: arc(LEFT, OUT, 0, 1), class: 'dials-track' }), S('path', { d: arc(LEFT, OUT, red, 1), class: 'dials-red' }), rpmLine);
  ticks(LEFT, OUT - 10, steps * 5, 5, 12, red);
  for (let i = 0; i <= steps; i++) label(LEFT, OUT - 39, i / steps, i, `num${i / steps >= red ? ' hot' : ''}`, 9);
  const rpmNeedle = hand(LEFT, IN + 14, OUT - 14, 4.5); // 内側の円にかからない長さ
  add(rpmNeedle, S('text', { x: LEFT, y: Y + 160, class: 'tiny mid' }, '×1000 rpm'));

  // ---- 左の内側: システム出力 ----
  const zero = -CHARGE / (100 - CHARGE), scale = (p) => (p - CHARGE) / (100 - CHARGE);
  const drive = line(arc(LEFT, IN, zero, 1), 'dials-drive'), charge = line(arc(LEFT, IN, zero, 0), 'dials-charge');
  add(S('path', { d: arc(LEFT, IN, zero, 1), class: 'dials-track' }), S('path', { d: arc(LEFT, IN, 0, zero), class: 'dials-charge-track' }), charge, drive);
  for (const p of [0, 50, 100]) {
    const [x1, y1] = at(LEFT, IN + 7, scale(p)), [x2, y2] = at(LEFT, IN - 11, scale(p));
    add(S('line', { x1, y1, x2, y2, class: 'tick major' }));
    label(LEFT, IN - 27, scale(p), p, 'tiny', 6);
  }
  const percent = S('text', { x: LEFT, y: Y + 22, class: 'value mid', 'font-size': 56 });
  const number = S('tspan'), sign = S('tspan', { class: 'small', dx: 3 }, '%');
  percent.append(number, sign);
  const caption = S('text', { x: LEFT, y: Y + 50, class: 'tiny mid' }, 'システム出力');
  add(percent, caption);
  add(S('text', { x: LEFT - 45, y: Y + 78, class: 'tiny mid' }, '充電'));

  // ---- 右: 車速 ----
  const count = c.speedMax / 20;
  const speedLine = line(arc(RIGHT, OUT, 0, 1), 'dials-speed');
  add(S('path', { d: arc(RIGHT, OUT, 0, 1), class: 'dials-track' }), speedLine);
  ticks(RIGHT, OUT - 10, count * 4, 4, 14);
  for (let i = 0; i <= count; i++) label(RIGHT, OUT - (i < 5 ? 45 : 51), i / count, i * 20, 'dials-kmh', 10);
  const speedNeedle = hand(RIGHT, 0, OUT - 14, 4.5);
  add(speedNeedle, S('circle', { cx: RIGHT, cy: Y, r: 21, class: 'dials-hub' }), S('text', { x: RIGHT, y: Y + 98, class: 'unit mid' }, 'km/h'));

  // ---- 中央: EVマーク・シフトレンジ・電池・燃料 ----
  const ev = evMark();
  ev.setAttribute('transform', 'translate(463 62) scale(.072)');
  const range = S('g', { class: 'range', role: 'img' });
  const mark = S('rect', { y: 208, width: 30, height: 36, rx: 6, class: 'range-now' });
  const letters = RANGE_NAMES.map((n, i) => S('text', { x: 452 + i * 32, y: 236, class: 'mid' }, n));
  range.append(mark, ...letters);
  range.style.display = 'none';
  add(ev, range);
  for (const [id, name, y, low] of [['soc', '電池', 392, -1], ['fuelLevel', '燃料', 440, 12]]) {
    const value = S('text', { x: 570, y, class: 'value end', 'font-size': 24 });
    const bar = S('rect', { x: 430, y: y + 9, width: 140, height: 6, rx: 3, class: 'dials-level' });
    bar.style.transformOrigin = '430px 0';
    add(S('text', { x: 430, y, class: 'tiny' }, name), value, S('rect', { x: 430, y: y + 9, width: 140, height: 6, rx: 3, class: 'groove' }), bar);
    on(id, (d, raw) => {
      value.textContent = `${d.text}${d.unit}`;
      bar.style.transform = `scaleX(${clamp((raw ?? 0) / 100)})`;
      bar.classList.toggle('warn', raw != null && raw <= low);
    });
  }

  on('shiftRange', (_, raw) => {
    range.style.display = raw == null ? 'none' : '';
    range.setAttribute('aria-label', `シフトレンジ ${RANGE_NAMES[raw] ?? '不明'}`);
    mark.style.display = RANGE_NAMES[raw] ? '' : 'none';
    if (RANGE_NAMES[raw]) mark.setAttribute('x', 437 + raw * 32);
    letters.forEach((n, i) => n.classList.toggle('now', i === raw));
  });

  // 受信の間を補って、なめらかに動かす
  let kmh = 0;
  const ease = (draw) => ({ goal: 0, now: NaN, draw });
  const hands = {
    rpm: ease((t) => { length(rpmLine, t); turn(rpmNeedle, LEFT, t); }),
    speed: ease((t) => { length(speedLine, t); turn(speedNeedle, RIGHT, t); }),
    share: ease((p) => { length(drive, p / 100); length(charge, p / CHARGE); }),
  };
  on('speed', (_, raw) => { kmh = raw; hands.speed.goal = clamp((raw ?? 0) / c.speedMax); });
  on('rpm', (_, raw) => {
    hands.rpm.goal = clamp((raw ?? 0) / rpmMax);
    ev.style.display = raw === 0 ? '' : 'none';
  });
  on('totalPower', (_, raw) => {
    const p = share(raw, kmh, c.systemMax);
    hands.share.goal = p ?? 0;
    number.textContent = p == null ? '--' : String(Math.round(p)).replace(/^-0$/, '0');
  });
  const move = (dt, jump) => {
    for (const h of Object.values(hands)) {
      if (h.now === h.goal) continue;
      const next = h.now + (h.goal - h.now) * (1 - Math.exp(-dt / 110));
      h.now = jump || !(Math.abs(h.goal - next) > 0.0005) ? h.goal : next;
      h.draw(h.now);
    }
  };
  return { node, move };
}
