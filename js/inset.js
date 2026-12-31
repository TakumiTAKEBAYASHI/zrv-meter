// iPhoneのノッチなどを避ける余白（env(safe-area-inset-*)）を、二重に空けないようにする。
// Bluefy は横画面で、余白の分だけ内側にページを置くのに、余白の値もそのまま伝えてくる
export const insetDone = (width, left, right, long) => left + right > 0 && width + left + right <= long + 1;

export const inset = { width: 0, left: 0, right: 0, done: false };

export function watchInset() {
  const probe = document.createElement('div'), root = document.documentElement;
  probe.style.cssText = 'position:fixed;left:0;right:0;top:0;height:0;visibility:hidden;pointer-events:none;padding:0 env(safe-area-inset-right) 0 env(safe-area-inset-left)';
  root.append(probe);
  const check = () => {
    const css = getComputedStyle(probe);
    Object.assign(inset, { width: probe.offsetWidth, left: parseFloat(css.paddingLeft) || 0, right: parseFloat(css.paddingRight) || 0 });
    inset.done = insetDone(inset.width, inset.left, inset.right, Math.max(screen.width, screen.height)); // iPhoneの screen は、横にしても縦のときの値
    root.classList.toggle('inset-done', inset.done);
  };
  check();
  new ResizeObserver(check).observe(probe); // 向きが変わると、幅か余白が変わる
}
