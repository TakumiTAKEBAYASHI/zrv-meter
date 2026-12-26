// 写真に写ったQRコードを読む。画像はこの端末の中だけで調べ、どこにも送らない（同梱の jsQR を使うときだけ読み込む）
const LIB = new URL('../vendor/qr/jsQR.js', import.meta.url);
// 画面を撮った写真は、細かすぎると画素の模様が邪魔になり、粗すぎると潰れるので、大きさを変えて試す
const SIZES = [1000, 600, 1600, 400, 2400];

// pixels(長辺) は { data, width, height } を返す
export function findQr(decode, pixels, longest) {
  const sizes = [...new Set(SIZES.map((s) => Math.min(s, longest)))];
  for (const size of sizes) {
    const { data, width, height } = pixels(size);
    const text = decode(data, width, height)?.data;
    if (text) return text;
  }
  return null;
}

// QRコードの中身がキーらしければ返す（ほかのQRコードの中身を外へ送らないため）
export const keyFrom = (text) => { const key = (text ?? '').trim(); return /^[A-Za-z0-9+/=_.-]{20,400}$/.test(key) ? key : null; };

export async function readQr(file) {
  await import(LIB);
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const longest = Math.max(image.naturalWidth, image.naturalHeight);
    const canvas = document.createElement('canvas');
    const g = canvas.getContext('2d', { willReadFrequently: true });
    return findQr(self.jsQR, (size) => {
      canvas.width = Math.max(1, Math.round((image.naturalWidth * size) / longest));
      canvas.height = Math.max(1, Math.round((image.naturalHeight * size) / longest));
      g.drawImage(image, 0, 0, canvas.width, canvas.height);
      return g.getImageData(0, 0, canvas.width, canvas.height);
    }, longest);
  } finally { URL.revokeObjectURL(url); }
}
