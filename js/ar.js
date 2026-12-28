// カメラの映像に、道の案内を重ねる。映像はこの端末の画面に映すだけで、保存も送信もしない。
// 道は平らとみなし、位置と進行方向は地図と同じ推定、カメラの傾きは重力の向きから求める
import { distanceText, toward } from './places.js';
import { isNear, turnDistance, turnPath } from './turns.js';

const RAD = Math.PI / 180;
const HEIGHT = 1.25; // 路面からカメラまでの高さ（m、ダッシュボードに置いた場合のおよその値）
const FOCAL = 0.8; // 焦点距離 ÷ 映像の長い辺。iPhoneの標準カメラの動画のおよその値
const FROM = 3, TO = 130, STEP = 3; // 帯を描く範囲（m）
const HALF = 1; // 帯の幅の半分（m）
const EVERY = 9; // 矢羽根の間隔（m）
const SMOOTH = 6; // 曲がり角の線を丸める範囲（m）
const SIGN_M = 400; // この距離から、曲がる場所に標識を立てる
const FRAME_MS = 33;
const STORE = 'zrv-ar-aim';

const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const n = Math.hypot(...a); return a.map((v) => v / n); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// 画面の右・上と、背面カメラの向き（端末座標）。angle: 画面の回転（0 / 90 / -90 / 180）
export function screenAxes(angle) {
  const right = { 90: [0, -1, 0], '-90': [0, 1, 0], 180: [-1, 0, 0] }[angle] ?? [1, 0, 0];
  return { right, up: cross([0, 0, 1], right), front: [0, 0, -1] };
}

// 車から見た位置 [右, 前, 上]（m、カメラが原点）を画面の位置にする関数を返す。カメラが上や下を向いていれば null
// up: 端末座標での上向き（null なら、まっすぐ立てたものとする）、yaw: カメラから見た車の前の向き（右が＋）
// f: 焦点距離（px）、lift: 画面を下へずらす量（rad）
export function projector({ up, angle = 0, yaw = 0, lift = 0, f, cx, cy }) {
  const s = screenAxes(angle), u = unit(up ?? s.up);
  const tilt = dot(s.front, u);
  if (Math.abs(tilt) > 0.8) return null;
  const front = unit(s.front.map((v, i) => v - u[i] * tilt)), right = cross(front, u);
  const c = Math.cos(yaw), n = Math.sin(yaw);
  return ([x, y, z]) => {
    const a = x * c + y * n, b = y * c - x * n;
    const p = [0, 1, 2].map((i) => a * right[i] + b * front[i] + z * u[i]);
    const deep = dot(p, s.front);
    return deep < 0.8 ? null : { x: cx + (f * dot(p, s.right)) / deep, y: cy - (f * dot(p, s.up)) / deep + lift * f, deep };
  };
}

// 道の始点から s（m）の場所 [経度, 緯度]
export function pointAt({ points, run }, s) {
  let a = 0, b = run.length - 1;
  if (s <= 0) return points[0];
  if (s >= run[b]) return points[b];
  while (b - a > 1) { const m = (a + b) >> 1; if (run[m] <= s) a = m; else b = m; }
  const k = (s - run[a]) / (run[b] - run[a] || 1);
  return [0, 1].map((i) => points[a][i] + (points[b][i] - points[a][i]) * k);
}

// 今いる道の上の場所を原点にした、道の形（東・北、m）。測位の横ずれで帯が車線から外れないよう、車は道の上にいるとみなす
export function roadFrom(route, gone) {
  const end = route.run.at(-1);
  const soft = (s) => { // 端では丸める範囲を狭める
    const r = Math.min(SMOOTH, Math.max(0, s), Math.max(0, end - s));
    const list = [-1, -0.5, 0, 0.5, 1].map((k) => pointAt(route, s + k * r));
    return [0, 1].map((i) => list.reduce((n, p) => n + p[i], 0) / list.length);
  };
  const [lon, lat] = soft(gone), kx = 111320 * Math.cos(lat * RAD);
  const at = (s) => { const p = soft(s); return [(p[0] - lon) * kx, (p[1] - lat) * 111320]; };
  const a = at(Math.max(0, gone - 8)), b = at(Math.min(end, gone + 8));
  return { at, end, heading: Math.atan2(b[0] - a[0], b[1] - a[1]) };
}

const load = () => {
  try { const v = JSON.parse(localStorage.getItem(STORE)); return Number.isFinite(v?.yaw) && Number.isFinite(v?.lift) ? v : null; } catch { return null; }
};
const PROBLEM = { NotAllowedError: 'カメラが許可されていません。iPhoneの設定で、このブラウザのカメラを許可してください。', NotFoundError: 'カメラが見つかりません。', NotReadableError: 'カメラを他のアプリが使っています。' };

export class ArView {
  // up / yaw / angle: 端末の傾き・車に対する向き・画面の回転を返す関数、locked: 走行中か、closed: 閉じたとき、shoot: 撮影
  constructor(box, { up, yaw, angle, locked, closed, shoot }) {
    Object.assign(this, { box, up, yaw, angle, locked, closed });
    box.innerHTML = `<video playsinline muted autoplay></video><canvas></canvas>
      <div class="ar-turn"><svg viewBox="-13 -13 26 26"><path/></svg><p><b></b><span></span><i></i></p></div>
      <p class="ar-text" role="status"></p>
      <p class="ar-speed"><b></b> km/h</p><p class="ar-left"></p><p class="ar-credit"></p>
      <div class="ar-buttons" data-no-capture><button class="ar-close" aria-label="カメラを閉じる">✕</button><button class="ar-shot">撮影</button><button class="ar-aim" aria-pressed="false">合わせる</button><button class="ar-auto">自動に戻す</button></div>`;
    const q = (s) => box.querySelector(s);
    Object.assign(this, { video: q('video'), canvas: q('canvas'), card: q('.ar-turn'), text: q('.ar-text'), speed: q('.ar-speed'), left: q('.ar-left'), credit: q('.ar-credit'), aimButton: q('.ar-aim'), autoButton: q('.ar-auto') });
    this.g = this.canvas.getContext('2d');
    this.on = false;
    this.aim = load(); // 手で合わせた向き。なければ自動
    this.problem = '';
    this.turn = 0;
    q('.ar-close').onclick = () => this.close();
    q('.ar-shot').onclick = shoot;
    this.aimButton.onclick = () => this.#aiming(!this.aiming);
    this.autoButton.onclick = () => { this.aim = null; this.#save(); };
    this.#aiming(false);
    this.#drag();
    document.addEventListener('visibilitychange', () => { if (this.on) { if (document.hidden) this.#stop(); else this.#camera(); } });
  }

  // iOSではタップ操作の中から呼ぶ必要がある
  open() {
    this.on = true;
    this.box.hidden = false;
    this.drawnAt = 0;
    this.level = null;
    this.bias = 0;
    return this.#camera();
  }

  close() {
    this.on = false;
    this.box.hidden = true;
    this.#aiming(false);
    this.#stop();
    this.closed();
  }

  #stop() {
    this.turn++;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = this.video.srcObject = null;
  }

  async #camera() {
    this.#stop();
    const { turn } = this;
    this.problem = '';
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('このブラウザではカメラの映像を使えません。');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
      if (turn !== this.turn) { stream.getTracks().forEach((t) => t.stop()); return; } // 待つ間に閉じられた
      this.stream = stream;
      this.video.srcObject = stream;
      await this.video.play();
    } catch (e) {
      if (turn !== this.turn) return;
      this.problem = PROBLEM[e.name] ?? `カメラを使えません（${e.message}）`;
    }
  }

  info() {
    const { videoWidth: w, videoHeight: h } = this.video;
    return `カメラ: ${this.problem || (this.on ? `${w}×${h}` : '未使用')} / 向き ${this.aim ? `手動 ${(this.aim.yaw / RAD).toFixed(1)}°・${(this.aim.lift / RAD).toFixed(1)}°` : '自動'}`;
  }

  // ---- 向き合わせ ----
  #aiming(on) {
    this.aiming = on;
    this.aimButton.setAttribute('aria-pressed', on);
    this.aimButton.textContent = on ? '完了' : '合わせる';
    this.autoButton.hidden = !on;
    this.box.classList.toggle('aiming', on);
  }

  #save() { try { if (this.aim) localStorage.setItem(STORE, JSON.stringify(this.aim)); else localStorage.removeItem(STORE); } catch { /* 今回だけ使う */ } }

  #drag() {
    let from = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.aiming || !e.isPrimary) return;
      from = { x: e.clientX, y: e.clientY, yaw: this.aim?.yaw ?? this.yaw(), lift: this.aim?.lift ?? 0 };
      this.canvas.setPointerCapture?.(e.pointerId);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!from || !this.aiming) return;
      const f = this.#lens().f;
      this.aim = { yaw: clamp(from.yaw + (e.clientX - from.x) / f, -1, 1), lift: clamp(from.lift + (e.clientY - from.y) / f, -0.6, 0.6) };
    });
    for (const type of ['pointerup', 'pointercancel']) this.canvas.addEventListener(type, () => { if (from) this.#save(); from = null; });
  }

  // 映像は画面いっぱいに広げ、はみ出た分を切って表示している
  #lens() {
    const w = this.box.clientWidth, h = this.box.clientHeight;
    const vw = this.video.videoWidth || (w > h ? 16 : 9), vh = this.video.videoHeight || (w > h ? 9 : 16);
    return { w, h, f: FOCAL * Math.max(vw, vh) * Math.max(w / vw, h / vh), cx: w / 2, cy: h / 2 };
  }

  // ---- 表示 ----
  // at: 現在地と進行方向、route: 道、left: RouteGuide.update() の値、dest: 目的地、note: 出せない理由
  draw({ at, kmh, route, left, time, dest, note, credit }, now = Date.now()) {
    if (!this.on || now - this.drawnAt < FRAME_MS) return;
    const dt = Math.min(1, (now - this.drawnAt) / 1000);
    this.drawnAt = now;
    if (this.aiming && this.locked()) this.#aiming(false);
    const lens = this.#lens(), { w, h } = lens, ratio = Math.min(2, devicePixelRatio || 1);
    if (this.canvas.width !== Math.round(w * ratio) || this.canvas.height !== Math.round(h * ratio)) { this.canvas.width = Math.round(w * ratio); this.canvas.height = Math.round(h * ratio); }
    const { g } = this;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, w, h);
    const up = this.up();
    if (up) this.level = this.level ? this.level.map((v, i) => v + (up[i] - v) * (1 - Math.exp(-dt / 0.2))) : up;
    const see = projector({ up: up && this.level, angle: this.angle(), yaw: this.aim?.yaw ?? this.yaw(), lift: this.aim?.lift ?? 0, ...lens });
    const next = left?.next ?? null;
    const say = this.problem || (this.aiming ? '画面をなぞって、横の線を遠くの地平線に、縦の線を車のまっすぐ前に合わせてください。'
      : !see ? 'iPhoneを立てて、カメラを前に向けてください。'
      : note || (!dest ? '目的地を設定すると、道の案内が出ます。' : !at ? 'GPS待ち…' : left?.off ? 'ルートから外れています'
      : at.heading == null ? '走り出すと、道の案内が出ます。' : ''));
    this.#hud({ next, kmh, say, left, time, at, dest, credit: route ? credit : '' });
    if (!see) return;
    if (this.aiming) { this.#guides(see, lens); return; }
    if (!at || at.heading == null) return;
    let heading = at.heading * RAD;
    if (route && left && !left.off) {
      const road = roadFrom(route, left.gone);
      // 道なりに走っている間に、進行方向のわずかなずれを道の向きに合わせる
      const gap = wrap(road.heading - heading);
      if (Math.abs(gap) < 15 * RAD && kmh !== 0) this.bias += (gap - this.bias) * (1 - Math.exp(-dt / 2));
      heading += this.bias;
      const c = Math.cos(heading), n = Math.sin(heading);
      const car = ([e, north], z = -HEIGHT) => [e * c - north * n, e * n + north * c, z];
      this.#ribbon(see, road, left.gone, car, h);
      if (next && next.m < SIGN_M) this.#sign(see, car(road.at(left.gone + next.m)), next, kmh, lens);
    }
    if (dest) this.#goal(see, at, dest, heading, lens);
  }

  #guides(see, { w, h }) {
    const { g } = this;
    const line = (a, b) => { if (!a || !b) return; g.beginPath(); g.moveTo(a.x, a.y); g.lineTo(b.x, b.y); g.stroke(); };
    g.strokeStyle = '#ffe629';
    g.lineWidth = 2;
    const far = (deg, z = 0) => see([1000 * Math.sin(deg * RAD), 1000 * Math.cos(deg * RAD), z]);
    line(far(-25), far(25));
    line(see([0, 4, -HEIGHT]), far(0, 150));
    g.strokeStyle = 'rgba(255,255,255,.7)'; // 車線の幅（約3.5m）の目安
    for (const x of [-1.75, 1.75]) line(see([x, 4, -HEIGHT]), see([x, 200, -HEIGHT]));
  }

  // 路面に敷く帯と矢羽根
  #ribbon(see, road, gone, car, h) {
    const { g } = this, left = [], right = [];
    const side = (s, x, y = 0) => { // 道に沿って y、横に x ずらした路面の点
      const a = road.at(s - 1), b = road.at(s + 1), p = road.at(s), n = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
      const t = [(b[0] - a[0]) / n, (b[1] - a[1]) / n];
      return see(car([p[0] + t[1] * x + t[0] * y, p[1] - t[0] * x + t[1] * y]));
    };
    const last = Math.min(TO, road.end - gone - 1);
    for (let d = FROM; d <= last; d += STEP) {
      const a = side(gone + d, -HALF), b = side(gone + d, HALF);
      if (a && b) { left.push(a); right.push(b); } else if (left.length) break;
    }
    if (left.length < 2) return;
    const shape = (list) => { g.beginPath(); list.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.closePath(); };
    const top = Math.min(...left.map((p) => p.y)), low = Math.min(h, Math.max(...left.map((p) => p.y)));
    const fill = g.createLinearGradient(0, low, 0, Math.min(top, low - 1));
    fill.addColorStop(0, 'rgba(40,140,255,.62)');
    fill.addColorStop(1, 'rgba(40,140,255,.3)');
    shape([...left, ...right.reverse()]);
    g.fillStyle = fill;
    g.fill();
    g.lineJoin = 'round';
    g.strokeStyle = 'rgba(190,225,255,.75)';
    g.lineWidth = 1.5;
    g.stroke();
    // 矢羽根は道に固定する。進むと手前へ流れてくる
    for (let s = Math.ceil((gone + FROM + 1) / EVERY) * EVERY; s < gone + last - 2; s += EVERY) {
      const v = [[0, 1.5], [0.75, 0], [0.75, -0.9], [0, 0.6], [-0.75, -0.9], [-0.75, 0]].map(([x, y]) => side(s, x, y));
      if (v.some((p) => !p)) continue;
      shape(v);
      g.fillStyle = `rgba(255,255,255,${clamp(1.1 - (s - gone) / TO, 0.15, 0.95)})`;
      g.fill();
    }
  }

  // 画面の外にあるものは、近いほうの端に寄せる
  #place(see, [x, y], z, { w, h }, r) {
    const p = see([x, y, z]);
    const out = !p || p.x < r || p.x > w - r;
    return { x: p ? clamp(p.x, r + 6, w - r - 6) : x < 0 ? r + 6 : w - r - 6, y: clamp(p && !out ? p.y : p?.y ?? h * 0.4, h * 0.3, h * 0.7), out };
  }

  #sign(see, at, next, kmh, lens) {
    const { g } = this, r = clamp((lens.f * 1.5) / Math.max(1, Math.hypot(at[0], at[1])), 26, 56);
    const p = this.#place(see, at, 2.6, lens, r), foot = see(at);
    g.lineWidth = 3;
    g.strokeStyle = '#fff';
    if (foot && !p.out && foot.y > p.y + r) { g.beginPath(); g.moveTo(foot.x, foot.y); g.lineTo(p.x, p.y + r); g.stroke(); }
    g.beginPath();
    g.arc(p.x, p.y, r, 0, 7);
    g.fillStyle = isNear(next.m, kmh) ? '#1668d8' : 'rgba(12,15,20,.85)';
    g.fill();
    g.stroke();
    g.save();
    g.translate(p.x, p.y);
    g.scale(r / 17, r / 17);
    g.lineWidth = 3.4;
    g.lineCap = g.lineJoin = 'round';
    g.stroke(new Path2D(turnPath(next.shape)));
    g.restore();
  }

  #goal(see, at, dest, heading, lens) {
    const { m, deg } = toward(at, dest), a = deg * RAD - heading, { g } = this;
    const near = Math.max(8, m);
    const p = this.#place(see, [near * Math.sin(a), near * Math.cos(a)], Math.min(6, near * 0.1), lens, 14);
    g.save();
    g.translate(p.x, p.y);
    g.fillStyle = '#ff4b3e';
    g.strokeStyle = '#fff';
    g.lineWidth = 1.5;
    const pin = new Path2D('M0,0C-3,-8 -10,-12 -10,-19A10,10 0 1 1 10,-19C10,-12 3,-8 0,0Z');
    g.fill(pin);
    g.stroke(pin);
    g.beginPath();
    g.arc(0, -19, 4, 0, 7);
    g.fillStyle = '#fff';
    g.fill();
    g.restore();
  }

  #hud({ next, kmh, say, left, time, at, dest, credit }) {
    const set = (node, text) => { if (node.textContent !== text) node.textContent = text; };
    this.card.hidden = !next;
    if (next) {
      this.card.classList.toggle('near', isNear(next.m, kmh));
      const d = turnPath(next.shape), path = this.card.querySelector('path');
      if (path.getAttribute('d') !== d) path.setAttribute('d', d);
      set(this.card.querySelector('b'), turnDistance(next.m));
      set(this.card.querySelector('span'), next.name ? `${next.text} ${next.name}` : next.text);
      set(this.card.querySelector('i'), next.then && `その先 ${next.then}`);
    }
    set(this.text, say);
    set(this.speed.firstChild, kmh == null ? '--' : String(Math.round(kmh)));
    const m = at && dest ? toward(at, dest).m : null;
    set(this.left, m == null ? '' : m < 40 ? '到着' : left ? `目的地まで ${distanceText(left.m)}${time ? `・約${time}` : ''}` : `目的地まで 直線${distanceText(m)}`);
    set(this.credit, credit);
    this.aimButton.disabled = this.locked();
  }
}
