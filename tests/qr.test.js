import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { findQr, keyFrom } from '../js/qr.js';

const lib = (f, name) => new Function('self', `${readFileSync(new URL(`../vendor/qr/${f}`, import.meta.url), 'utf8')}\nreturn typeof ${name} === 'undefined' ? self.${name} : ${name};`)({});
const jsQR = lib('jsQR.js', 'jsQR'), qrcode = lib('qrcode.js', 'qrcode');

// 明るさが傾き、少し回って、雑音のある写真のような画素
function photo(text, size, turn = 0.1) {
  const qr = qrcode(0, 'M'); qr.addData(text, 'Byte'); qr.make();
  const n = qr.getModuleCount(), data = new Uint8ClampedArray(size * size * 4).fill(255);
  const dot = (size * 0.6) / n, c = Math.cos(turn), s = Math.sin(turn);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = x - size / 2, dy = y - size / 2;
    const u = Math.floor((dx * c + dy * s) / dot + n / 2), v = Math.floor((dy * c - dx * s) / dot + n / 2);
    const inside = u >= -4 && v >= -4 && u < n + 4 && v < n + 4;
    const dark = !inside || (u >= 0 && v >= 0 && u < n && v < n && qr.isDark(v, u));
    data.fill((dark ? 30 : 190) + (x / size) * 40 + ((x * 7 + y * 13) % 11), (y * size + x) * 4, (y * size + x) * 4 + 3);
  }
  return { data, width: size, height: size };
}

test('作ったQRコードを、写真のような画像から読み取れる', () => {
  for (const length of [56, 120, 200]) {
    const key = 'eyJvcmciOiI1YjNjZTM1OTc4-_+/='.repeat(8).slice(0, length);
    assert.equal(findQr(jsQR, (size) => photo(key, size), 3000), key);
  }
});

test('読めなければ大きさを変えて試し、小さい画像は拡大しない', () => {
  const sizes = [];
  assert.equal(findQr(() => null, (size) => { sizes.push(size); return {}; }, 800), null);
  assert.deepEqual(sizes, [800, 600, 400]);
});

test('キーでないQRコードは使わない', () => {
  assert.equal(keyFrom(' eyJvcmciOiI1YjNjZTM1OTc4\n'), 'eyJvcmciOiI1YjNjZTM1OTc4');
  for (const t of ['https://example.com/abcdefghijk', 'short', '', null, 'a b'.repeat(20)]) assert.equal(keyFrom(t), null);
});
