// 上下のスワイプで 0（閉）〜1（開）を動かす。下で開き、上で閉じる。指についてきて、離すと近いほうか、はじいた向きへ進む
const DRAG = 12; // これより動いたらスワイプとみなす（px）
const FLICK = 0.35; // px/ms

// 離したときに開くか。m: 今の開き具合、v: 下向きの速さ（px/ms）
export const settle = (m, v) => (Math.abs(v) > FLICK ? v > 0 : m > 0.5);

// 広げた地図の下の帯か（中央は、速度の盛り上がりとつまみまで）。ここから上へのスワイプかタップで、メーターへ戻る
export function onBand(box, x, y) {
  const r = box.getBoundingClientRect(), px = (name) => parseFloat(box.style.getPropertyValue(name)) || 0;
  const middle = Math.abs(x - r.left - r.width / 2) < r.width * 0.12;
  return y > r.bottom - px('--band') - (middle ? px('--dome') + 24 : 12);
}

// side: 閉じているときの左右のスワイプ。{ set: (ずらした量 -1〜1、右が正) => {}, done: 端まで動いたとき, range: 端までの指の移動量（px）を返す関数 }
// skip: この場所から始めた動きを、スワイプとして扱わないか（地図を動かす操作など）。戻り値は、開閉を直接動かす関数
// range: 0から1までに必要な指の移動量（px）を返す関数
export function slide(area, { get, set, range, still, store, opened, skip, side }) {
  let from = null, frame = 0, dragged = false, finish = null; // finish: 左右の動きの途中なら、最後まで進める
  const sideways = (o, goal) => {
    let turn = 0, last = performance.now();
    finish = () => { cancelAnimationFrame(turn); finish = null; if (goal) side.done(); else side.set(0); };
    const move = (now) => {
      o += (goal - o) * (1 - Math.exp(-Math.max(0, now - last) / 80));
      last = now;
      if (still.matches || Math.abs(goal - o) < 0.004) { finish?.(); return; }
      side.set(o);
      turn = requestAnimationFrame(move);
    };
    turn = requestAnimationFrame(move);
  };
  const go = (goal) => {
    cancelAnimationFrame(frame);
    try { localStorage.setItem(store, goal ? 'on' : 'off'); } catch { /* 今回だけ使う */ }
    let last = performance.now();
    const move = (now) => {
      const next = get() + (goal - get()) * (1 - Math.exp(-Math.max(0, now - last) / 80));
      last = now;
      if (still.matches || Math.abs(goal - next) < 0.004) { set(goal); return; }
      set(next);
      frame = requestAnimationFrame(move);
    };
    frame = requestAnimationFrame(move);
  };
  area.addEventListener('pointerdown', (e) => {
    dragged = false;
    if (!e.isPrimary || e.button || skip?.(e)) return;
    from = { id: e.pointerId, x: e.clientX, y: e.clientY, m: get(), on: false, trail: [[e.timeStamp, e.clientY, e.clientX]] };
  });
  addEventListener('pointermove', (e) => {
    if (e.pointerId !== from?.id) return;
    const dy = e.clientY - from.y;
    if (!from.on) {
      if (Math.hypot(dy, e.clientX - from.x) < DRAG) return;
      if (Math.abs(e.clientX - from.x) > Math.abs(dy)) { // 横の動き
        if (!side || get() > 0) { from = null; return; }
        from.side = true;
      }
      finish?.();
      cancelAnimationFrame(frame);
      from.on = dragged = true;
      from.m = get();
    }
    from.trail.push([e.timeStamp, e.clientY, e.clientX]);
    while (from.trail.length > 2 && from.trail[0][0] < e.timeStamp - 100) from.trail.shift();
    if (from.side) side.set(from.o = Math.max(-1, Math.min(1, (e.clientX - from.x) / side.range())));
    else set(Math.max(0, Math.min(1, from.m + dy / range())));
  });
  const end = (e) => {
    if (e.pointerId !== from?.id) return;
    const { on, trail, side: across, o } = from;
    from = null;
    if (!on) return;
    const [t, y, x] = trail[0], [t2, y2, x2] = trail.at(-1);
    const v = (e.timeStamp - t2 > 100 ? 0 : across ? x2 - x : y2 - y) / Math.max(1, t2 - t);
    if (across) { // 4分の1を超えていれば切り替える
      const way = Math.sign(o); sideways(o, e.type !== 'pointercancel' && settle(Math.abs(o) * 2, v * way) ? way : 0);
      return;
    }
    const open = settle(get(), v);
    if (open) opened();
    go(open ? 1 : 0);
  };
  addEventListener('pointerup', end);
  addEventListener('pointercancel', end);
  // スワイプの終わりを、タップとして扱わない
  area.addEventListener('click', (e) => { if (dragged) { dragged = false; e.stopPropagation(); e.preventDefault(); } }, true);
  let saved;
  try { saved = localStorage.getItem(store); } catch { /* 毎回閉じた状態から */ }
  if (saved === 'on') set(1);
  return go;
}
