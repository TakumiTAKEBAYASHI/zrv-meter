// 自車の絵の代わりに使う画像。選んだスクリーンショット（公式サイトの ZR-V を後ろ斜め上から見た画面）から、車だけを切り抜く
// 画像はこの端末の中だけで扱い、どこにも送らない。座標は js/car.js の車の形と同じ
const KEY = 'zrv-car-photo';
export const BOX = { x: 292, y: 750, width: 338, height: 320 }; // 切り抜いた画像が占める範囲
const OUTLINE = '298.8,800.8 298,803 297.8,808 298.8,810.5 300.8,812.5 308.8,813.5 320.5,813.2 322.5,815.2 324.8,819.8 321.8,841.5 320,847 315.8,849.8 314.5,853 314,857 315.5,862.2 313.5,870.2 309.8,878 306,879.5 304,881.5 302.5,886.5 303.8,892.5 299.8,907.2 297.5,934.2 296.8,975 299,990.8 298.8,1000 300,1050.2 303,1060 310,1067 333,1067 340.8,1062.2 343.2,1057 572.8,1057 575.2,1062.2 583,1067 606,1067 613,1060 615.2,1052.8 616.5,1013.2 616.2,987.2 618.2,973.5 618.2,955.5 617,921 615.8,905.2 612.8,893.8 614.2,887.8 613.4,883 611,880 607.5,879 606.2,877 604,862.8 605.5,857 604.2,850.8 601,847.2 600.5,839 597.8,818.2 599.5,815 600.8,814 615.8,814 621,812.5 622.8,810.5 623.5,807.5 622.8,802 620.8,799.5 611.2,794.5 603,792.2 598.2,792 595.5,793 592.8,795.8 590.8,805.8 589.2,806.2 576.8,795 569.8,776.5 566.8,770.8 562.8,765 560.2,762.5 556,760.2 550.8,760.3 539.8,758.5 499.2,755 453.5,754 410,755.5 378.5,758.5 369,760 364,760 360.5,761.8 358,764.2 354.2,769.8 349,782 344.2,796.2 332.5,808 331.5,808 330.8,806.8 329.8,799.2 328.5,795.2 326,792.8 322.8,791.5 316.8,792 308.8,794.5 302.2,797.8';

// 車の色によらず「内側が暗く、外側の床が明るい」縁。[x, y, 外へ向かう向き]。左右のミラーとタイヤ
const EDGES = [[297.9, 806, -1, 0], [623.3, 807, 1, 0], [317, 792, -0.2, -1], [600, 792, 0.1, -1], [310, 813.5, 0, 1], [608, 814, 0, 1], [299.3, 1025, -1, 0], [616.3, 1025, 1, 0], [300, 1045, -1, 0], [615.4, 1045, 1, 0]];
const MIN_GAP = 45, MIN_EDGE = 12; // 見つけたとみなす、縁の明るさの差（平均と、いちばん小さいところ）
const LEFT = 292, RIGHT = 628, TOP = 786, BOTTOM = 1050; // 縁を調べるのに要る範囲

// gray(長辺) は、その大きさに縮めた画像の明るさ { data, width, height } を返す
// 見つかれば { x, y, k }（元の画像での、座標の原点の位置と、1あたりの画素数）、なければ null
export function findCar(gray, longest) {
  const look = ({ data, width, height }, x, y, k, reach) => {
    const at = (u, v) => {
      const px = x + u * k - 0.5, py = y + v * k - 0.5, i = Math.floor(px), j = Math.floor(py);
      if (i < 0 || j < 0 || i + 1 >= width || j + 1 >= height) return null;
      const a = px - i, b = py - j, n = j * width + i;
      return (data[n] * (1 - a) + data[n + 1] * a) * (1 - b) + (data[n + width] * (1 - a) + data[n + width + 1] * a) * b;
    };
    let sum = 0, least = Infinity;
    for (let i = 0; i < EDGES.length; i++) {
      const [u, v, dx, dy] = EDGES[i], out = at(u + dx * reach, v + dy * reach), inside = at(u - dx * reach, v - dy * reach);
      if (out == null || inside == null) return { score: -Infinity, least: -Infinity };
      const gap = Math.min(120, out - inside);
      if (reach > 2 && i < 4 && gap < 8) return { score: -Infinity, least: -Infinity }; // 粗く探すときは、早めに見切る
      sum += gap;
      least = Math.min(least, gap);
    }
    return { score: sum / EDGES.length, least };
  };
  // 粗く: 小さい画像で、位置と大きさを総当たりする
  const size = Math.min(640, longest), small = gray(size), found = [];
  for (let k = (small.width * 0.22) / (RIGHT - LEFT); k <= small.width / (RIGHT - LEFT); k *= 1.025) {
    let best = null;
    for (let y = Math.ceil(-TOP * k); y < small.height - BOTTOM * k; y++) for (let x = Math.ceil(-LEFT * k); x < small.width - RIGHT * k; x++) {
      const { score } = look(small, x, y, k, 3.5);
      if (score > (best?.score ?? MIN_GAP * 0.6)) best = { x, y, k, score };
    }
    if (best) found.push(best);
  }
  found.sort((a, b) => b.score - a.score);
  // 細かく: 大きい画像で、少しずつ動かして縁に合わせる
  const full = Math.min(2600, longest), large = found.length ? gray(full) : null, up = full / size;
  let best = null;
  for (const f of found.slice(0, 4)) {
    let now = { x: f.x * up, y: f.y * up, k: f.k * up };
    for (const reach of [2.5, 1.4]) {
      let score = look(large, now.x, now.y, now.k, reach).score;
      for (let step = reach > 2 ? 4 : 1; step >= 0.25; step /= 2) for (let moved = true, n = 0; moved && n < 40; n++) {
        moved = false;
        for (const [dx, dy, dk] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
          const k = now.k + (dk * step) / 160; // 大きさは、車の中心（458, 920）を動かさずに変える
          const next = { x: now.x + dx * step - 458 * (k - now.k), y: now.y + dy * step - 920 * (k - now.k), k };
          const s = look(large, next.x, next.y, k, reach).score;
          if (s > score + 0.01) { now = next; score = s; moved = true; }
        }
      }
    }
    const { score, least } = look(large, now.x, now.y, now.k, 1.4);
    if (score >= MIN_GAP && least >= MIN_EDGE && score > (best?.score ?? 0)) best = { ...now, score };
  }
  const back = longest / full;
  return best && { x: best.x * back, y: best.y * back, k: best.k * back };
}

// 画像のファイルから車を切り抜き、PNG の data URL にする。見つからなければ null
export async function cutCar(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const w = image.naturalWidth, h = image.naturalHeight, longest = Math.max(w, h);
    const canvas = document.createElement('canvas'), g = canvas.getContext('2d', { willReadFrequently: true });
    const spot = findCar((size) => {
      canvas.width = Math.max(1, Math.round((w * size) / longest));
      canvas.height = Math.max(1, Math.round((h * size) / longest));
      g.imageSmoothingQuality = 'high';
      g.drawImage(image, 0, 0, canvas.width, canvas.height);
      const { data } = g.getImageData(0, 0, canvas.width, canvas.height), gray = new Uint8ClampedArray(data.length / 4);
      for (let i = 0; i < gray.length; i++) gray[i] = data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11;
      return { data: gray, width: canvas.width, height: canvas.height };
    }, longest);
    if (!spot) return null;
    const scale = Math.min(3, Math.max(1, spot.k));
    canvas.width = Math.round(BOX.width * scale);
    canvas.height = Math.round(BOX.height * scale);
    g.setTransform(scale, 0, 0, scale, -BOX.x * scale, -BOX.y * scale);
    g.imageSmoothingQuality = 'high';
    g.drawImage(image, -spot.x / spot.k, -spot.y / spot.k, w / spot.k, h / spot.k);
    // 輪郭の外を消す。床の色が縁に残らないよう、少し内側まで削る
    const outline = new Path2D(`M${OUTLINE.replaceAll(' ', 'L')}Z`);
    g.globalCompositeOperation = 'destination-in';
    g.fill(outline);
    g.globalCompositeOperation = 'destination-out';
    g.lineWidth = 1.3;
    g.lineJoin = 'round';
    g.stroke(outline);
    return canvas.toDataURL('image/png');
  } finally { URL.revokeObjectURL(url); }
}

export function loadPhoto() {
  try { const url = localStorage.getItem(KEY); return url?.startsWith('data:image/png;base64,') ? url : null; } catch { return null; }
}
// 保存できたら true。url が null なら消す
export function savePhoto(url) {
  try { if (url) localStorage.setItem(KEY, url); else localStorage.removeItem(KEY); return true; } catch { return false; }
}
