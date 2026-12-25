// iPhoneの加速度センサーから、車の前後・左右のGを求める
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const n = Math.hypot(...a); return n ? a.map((v) => v / n) : null; };

// deviceorientation の角度から、端末座標での「上」向きを求める
export function upFromAngles(beta, gamma) {
  const b = (beta * Math.PI) / 180, g = (gamma * Math.PI) / 180;
  return [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)];
}

// acc: 重力を除いた加速度、withGravity: 重力込み（m/s²、端末座標）
// refUp: 角度から求めた上向き。iOSは加速度の符号が規格と逆なので、これで判定する
// screenAngle: 画面の回転（0 / 90 / -90）
// 画面が運転者側を向いている前提で、{ lat: 右向き, long: 前向き } を G で返す
export function carG(acc, withGravity, refUp, screenAngle, ios) {
  const g = withGravity.map((v, i) => v - acc[i]);
  if (Math.hypot(...g) < 5) return null;
  const sign = refUp && Math.abs(dot(g, refUp)) > 2 ? Math.sign(dot(g, refUp)) : ios ? -1 : 1;
  const up = unit(g).map((v) => v * sign);
  const right = screenAngle === 0 ? [1, 0, 0] : [0, screenAngle === 90 ? -1 : 1, 0];
  const r = unit(right.map((v, i) => v - up[i] * dot(right, up)));
  if (!r) return null;
  const f = cross(up, r);
  return { lat: (sign * dot(acc, r)) / 9.81, long: (sign * dot(acc, f)) / 9.81 };
}

// 静止中に集めた加速度（m/s²）から、差し引くずれを求める。動いていたら null
export function restBias(samples) {
  if (samples.length < 15) return null;
  const mean = [0, 1, 2].map((i) => samples.reduce((n, s) => n + s[i], 0) / samples.length);
  const shake = Math.sqrt(samples.reduce((n, s) => n + s.reduce((m, v, i) => m + (v - mean[i]) ** 2, 0), 0) / samples.length);
  return shake < 0.05 * 9.81 && Math.hypot(...mean) < 0.15 * 9.81 ? mean : null;
}

const STORE = 'zrv-g-bias';
const loadBias = () => {
  try {
    const b = JSON.parse(localStorage.getItem(STORE));
    return Array.isArray(b) && b.length === 3 && b.every(Number.isFinite) ? b : [0, 0, 0];
  } catch { return [0, 0, 0]; }
};

const TAU = 180; // ms。路面の振動をならす
const vec = (v) => (v && v.x != null && v.y != null && v.z != null ? [v.x, v.y, v.z] : null);
const angle = () => {
  const a = window.orientation ?? screen.orientation?.angle ?? 0;
  return a === 270 ? -90 : a;
};

export class GSensor {
  constructor() {
    this.state = 'DeviceMotionEvent' in window ? 'ask' : 'none'; // ask / wait / on / none
    this.value = null;
    this.refUp = null;
    this.bias = loadBias(); // 端末座標なので、画面の向きを変えても使える
    this.samples = null; // 調整中だけ配列
    this.ios = /iPhone|iPad|Macintosh/.test(navigator.userAgent);
  }

  // iOSではタップ操作の中から呼ぶ必要がある
  async start() {
    if (this.state !== 'ask') return;
    try {
      const need = [window.DeviceMotionEvent, window.DeviceOrientationEvent].filter((E) => E?.requestPermission);
      const got = await Promise.all(need.map((E) => E.requestPermission()));
      if (got[0] && got[0] !== 'granted') { this.state = 'denied'; return; }
    } catch { return; } // タップ以外から呼ばれた場合など。もう一度タップできる
    if (this.state !== 'ask') return;
    this.state = 'wait';
    window.addEventListener('deviceorientation', (e) => {
      if (e.beta != null && e.gamma != null) this.refUp = upFromAngles(e.beta, e.gamma);
    });
    window.addEventListener('devicemotion', (e) => this.#motion(e));
    setTimeout(() => { if (this.state === 'wait') this.state = 'none'; }, 3000);
  }

  // 静止中のずれを測る。動いていたら null。反映は setBias() で行う
  async calibrate() {
    if (this.state !== 'on' || this.samples) return null;
    this.samples = [];
    await new Promise((resolve) => { setTimeout(resolve, 1500); });
    const bias = restBias(this.samples);
    this.samples = null;
    return bias;
  }

  setBias(bias) {
    this.bias = bias;
    this.value = null; // なまし途中の古い値を残さない
    try { localStorage.setItem(STORE, JSON.stringify(bias)); } catch { /* 保存できなくても今回は使える */ }
  }

  #motion(e) {
    const acc = vec(e.acceleration), all = vec(e.accelerationIncludingGravity);
    if (!acc || !all) return;
    this.samples?.push(acc);
    const zero = (v) => v.map((n, i) => n - this.bias[i]);
    const g = carG(zero(acc), zero(all), this.refUp, angle(), this.ios);
    if (!g) return;
    this.state = 'on';
    const now = performance.now();
    const k = this.value ? 1 - Math.exp(-(now - this.at) / TAU) : 1;
    this.at = now;
    this.value = this.value
      ? { lat: this.value.lat + (g.lat - this.value.lat) * k, long: this.value.long + (g.long - this.value.long) * k }
      : g;
  }
}
