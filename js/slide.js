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

// skip: この場所から始めた動きを、スワイプとして扱わないか（地図を動かす操作など）。戻り値は、開閉を直接動かす関数
// range: 0から1までに必要な指の移動量（px）を返す関数
export function slide(area, { get, set, range, still, store, opened, skip }) {
  let from = null, frame = 0, dragged = false;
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
    from = { id: e.pointerId, x: e.clientX, y: e.clientY, m: get(), on: false, trail: [[e.timeStamp, e.clientY]] };
  });
  addEventListener('pointermove', (e) => {
    if (e.pointerId !== from?.id) return;
    const dy = e.clientY - from.y;
    if (!from.on) {
      if (Math.hypot(dy, e.clientX - from.x) < DRAG) return;
      if (Math.abs(e.clientX - from.x) > Math.abs(dy)) { from = null; return; } // 横の動き
      cancelAnimationFrame(frame);
      from.on = dragged = true;
      from.m = get();
    }
    from.trail.push([e.timeStamp, e.clientY]);
    while (from.trail.length > 2 && from.trail[0][0] < e.timeStamp - 100) from.trail.shift();
    set(Math.max(0, Math.min(1, from.m + dy / range())));
  });
  const end = (e) => {
    if (e.pointerId !== from?.id) return;
    const { on, trail } = from;
    from = null;
    if (!on) return;
    const [t, y] = trail[0], [t2, y2] = trail.at(-1);
    const open = settle(get(), e.timeStamp - t2 > 100 ? 0 : (y2 - y) / Math.max(1, t2 - t));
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
