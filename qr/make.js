// キーをQRコードにする。通信はしない（index.html の Content-Security-Policy でも禁じている）
const field = document.getElementById('key'), code = document.getElementById('code'), state = document.getElementById('state');
function draw() {
  const key = field.value.replace(/\s/g, '');
  const ok = /^[A-Za-z0-9+/=_.-]{20,400}$/.test(key);
  code.hidden = !ok;
  state.textContent = !key ? '' : ok ? `${key.length}文字` : 'キーの形ではないようです。コピーした範囲を確かめてください。';
  if (!ok) return;
  const qr = qrcode(0, 'M');
  qr.addData(key, 'Byte');
  qr.make();
  const n = qr.getModuleCount(), edge = 4, dot = 8;
  code.width = code.height = (n + edge * 2) * dot;
  const g = code.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, code.width, code.height);
  g.fillStyle = '#000';
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark(y, x)) g.fillRect((x + edge) * dot, (y + edge) * dot, dot, dot);
}
field.oninput = draw;
field.value = ''; // 戻ったときに、前のキーを残さない
