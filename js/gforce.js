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
// 画面が運転者側を向いている前提で、{ lat: 右向き, long: 前向き, vert: 上向き } を G で返す
export function carG(acc, withGravity, refUp, screenAngle, ios) {
  const g = withGravity.map((v, i) => v - acc[i]);
  if (Math.hypot(...g) < 5) return null;
  const sign = refUp && Math.abs(dot(g, refUp)) > 2 ? Math.sign(dot(g, refUp)) : ios ? -1 : 1;
  const up = unit(g).map((v) => v * sign);
  const right = screenAngle === 0 ? [1, 0, 0] : [0, screenAngle === 90 ? -1 : 1, 0];
  const r = unit(right.map((v, i) => v - up[i] * dot(right, up)));
  if (!r) return null;
  const f = cross(up, r);
  return { lat: (sign * dot(acc, r)) / 9.81, long: (sign * dot(acc, f)) / 9.81, vert: (sign * dot(acc, up)) / 9.81, up };
}

// 上から見た回転の速さ（度/秒）。rotationRate の軸の並びは規格とiOSで違うことがあるので、両方を返す
export const turnRates = ([a, b, c], up) => [dot([b, c, a], up), dot([a, b, c], up)];

// 静止中に集めた加速度（m/s²）から、差し引くずれを求める。動いていたら null
export function restBias(samples) {
  if (samples.length < 15) return null;
  const mean = [0, 1, 2].map((i) => samples.reduce((n, s) => n + s[i], 0) / samples.length);
  const shake = Math.sqrt(samples.reduce((n, s) => n + s.reduce((m, v, i) => m + (v - mean[i]) ** 2, 0), 0) / samples.length);
  return shake < 0.05 * 9.81 && Math.hypot(...mean) < 0.15 * 9.81 ? mean : null;
}

const STORE = 'zrv-g-bias', STORE_YAW = 'zrv-g-yaw';
const loadYaw = () => {
  try { const y = Number(localStorage.getItem(STORE_YAW)); return Math.abs(y) <= Math.PI / 3 ? y : 0; } catch { return 0; }
};
const loadBias = () => {
  try {
    const b = JSON.parse(localStorage.getItem(STORE));
    return Array.isArray(b) && b.length === 3 && b.every(Number.isFinite) ? b : [0, 0, 0];
  } catch { return [0, 0, 0]; }
};

// 段差でiPhoneがガタついても点が飛ばないようにする
// 1. 直近の中央値を使い、突発的な値を捨てる  2. 上下に揺れている間だけ、強くなます
const MEDIAN_MS = 260, TAU = 130, TAU_ROUGH = 800;
const median = (list) => { const s = [...list].sort((a, b) => a - b); return s[s.length >> 1]; };
export class BumpFilter {
  constructor() { this.recent = []; this.rough = 0; this.value = null; }

  push(t, g) {
    const dt = this.at == null ? 0 : Math.max(0, t - this.at);
    this.at = t;
    this.recent.push({ t, ...g });
    while (this.recent[0].t < t - MEDIAN_MS) this.recent.shift();
    // 揺れの強さ: 上がるときはすぐ、下がるときは約0.4秒かけて
    const hit = Math.abs(g.vert ?? 0);
    this.rough = Math.max(hit, this.rough * Math.exp(-dt / 400));
    const tau = TAU + TAU_ROUGH * Math.min(1, Math.max(0, this.rough - 0.2) / 0.3);
    const to = { lat: median(this.recent.map((v) => v.lat)), long: median(this.recent.map((v) => v.long)) };
    const k = this.value ? 1 - Math.exp(-dt / tau) : 1;
    const from = this.value ?? to;
    this.value = { lat: from.lat + (to.lat - from.lat) * k, long: from.long + (to.long - from.long) * k };
    return this.value;
  }
}

// iPhoneを斜めに置いたときの、車の「前」の向きを覚える。
// 速度の増減と、そのとき感じた水平の力の向きを比べる
const WINDOW = 1800; // ms
const LAG = 250; // 速度が届くまでの遅れ（およその値）
const MAX_YAW = Math.PI / 3;
export class HeadingLearner {
  constructor(yaw = 0) { this.yaw = yaw; this.reset(); }

  // 覚え直す。新しい向きが分かるまでは、前の値を使う
  reset() {
    this.learned = false;
    this.buffer = [];
    this.from = null;
    this.sum = { lat: 0, long: 0, size: 0, count: 0 };
  }

  // rot: 回転の速さ（度/秒、3軸）。分からなければ null
  motion(t, g, rot) {
    this.buffer.push({ t, lat: g.lat, long: g.long, rot });
    while (this.buffer[0].t < t - 5000) this.buffer.shift();
  }

  // 新しい速度（km/h）が届くたびに呼ぶ。向きを更新したら true
  speed(t, kmh) {
    const from = this.from;
    if (!from || t - from.t > 4000) { this.from = { t, kmh }; return false; }
    if (t - from.t < WINDOW) return false;
    this.from = { t, kmh };
    const a = (kmh - from.kmh) / 3.6 / ((t - from.t) / 1000) / 9.81;
    if (Math.abs(a) < 0.06) return false; // ほぼ一定の速度
    const list = this.buffer.filter((v) => v.t >= from.t - LAG && v.t < t - LAG);
    if (list.length < 30) return false;
    const mean = (f) => list.reduce((n, v) => n + f(v), 0) / list.length;
    if (list[0].rot && Math.hypot(...[0, 1, 2].map((i) => mean((v) => v.rot?.[i] ?? 0))) > 4) return false; // カーブ中
    const lat = mean((v) => v.lat), long = mean((v) => v.long);
    const size = Math.hypot(lat, long);
    if (size < Math.abs(a) * 0.5 || size > Math.abs(a) * 1.8) return false; // 速度の変化と合わない
    const s = this.sum;
    s.lat = s.lat * 0.9 + a * lat;
    s.long = s.long * 0.9 + a * long;
    s.size = s.size * 0.9 + Math.abs(a) * size;
    s.count++;
    const yaw = Math.atan2(s.lat, s.long);
    // 十分な回数、同じ向きにそろったときだけ採用する
    if (s.count < 4 || Math.hypot(s.lat, s.long) < s.size * 0.9 || Math.abs(yaw) > MAX_YAW) return false;
    this.yaw = yaw;
    this.learned = true;
    return true;
  }

  // 画面基準の前後左右 → 車の前後左右
  toCar(g) {
    const c = Math.cos(this.yaw), n = Math.sin(this.yaw);
    return { lat: g.lat * c - g.long * n, long: g.lat * n + g.long * c, vert: g.vert };
  }
}

const vec = (v) => (v && v.x != null && v.y != null && v.z != null ? [v.x, v.y, v.z] : null);
export const angle = () => {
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
    this.turns = { record: [0, 0, 0], map: [0, 0, 0] }; // 使い道ごとに、前回取り出してからの回転の合計2通りと、件数
    this.filter = new BumpFilter();
    this.heading = new HeadingLearner(loadYaw());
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

  // 置き直したときに押す想定なので、向きも覚え直す
  setBias(bias) {
    this.bias = bias;
    this.value = null;
    this.filter = new BumpFilter(); // なまし途中の古い値を残さない
    this.heading.reset();
    try { localStorage.setItem(STORE, JSON.stringify(bias)); } catch { /* 保存できなくても今回は使える */ }
  }

  speed(t, kmh) {
    if (this.state !== 'on' || !this.heading.speed(t, kmh)) return;
    try { localStorage.setItem(STORE_YAW, String(this.heading.yaw)); } catch { /* 今回だけ使う */ }
  }

  // 前回からの平均の回転の速さ。なければ null
  takeTurn(user = 'record') {
    const [a, b, n] = this.turns[user];
    this.turns[user] = [0, 0, 0];
    return n ? [a / n, b / n] : null;
  }

  info() {
    if (this.state !== 'on') return 'Gメーター: 未使用';
    const deg = Math.round((this.heading.yaw * 180) / Math.PI);
    return `Gメーター: 向きの補正 ${deg}°（${this.heading.learned ? '学習済み' : `学習中 ${Math.min(3, this.heading.sum.count)}/4`}）`;
  }

  #motion(e) {
    const acc = vec(e.acceleration), all = vec(e.accelerationIncludingGravity);
    if (!acc || !all) return;
    this.samples?.push(acc);
    const zero = (v) => v.map((n, i) => n - this.bias[i]);
    const g = carG(zero(acc), zero(all), this.refUp, angle(), this.ios);
    if (!g) return;
    this.state = 'on';
    const now = Date.now();
    const r = e.rotationRate;
    if (r && r.alpha != null) turnRates([r.alpha, r.beta, r.gamma], g.up).forEach((v, i) => { for (const s of Object.values(this.turns)) { s[i] += v; if (i) s[2]++; } });
    this.heading.motion(now, g, r && r.alpha != null ? [r.alpha, r.beta, r.gamma] : null);
    this.value = this.filter.push(now, this.heading.toCar(g));
  }
}
