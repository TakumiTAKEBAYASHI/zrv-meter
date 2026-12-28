// 目的地までの道を openrouteservice に尋ね、進み具合を求める。現在地と目的地の位置が送られる。
// キーは利用者が各自で取り、この端末のブラウザ内だけに保存する（公開するファイルや診断結果には入れない）
import { toward } from './places.js';
import { nextTurn, turnsFrom } from './turns.js';

const API = 'https://api.heigit.org/openrouteservice/v2/directions/driving-car/geojson';
export const ROUTE_CREDIT = '© openrouteservice by HeiGIT';
const OFF_M = 60, OFF_MS = 8000; // 道からこれだけ離れた状態が続いたら引き直す
const AGAIN_MS = 30000, RETRY_MS = 60000; // 尋ねる間隔の下限（回数の上限を守るため）
const NEAR_M = 60;
const AHEAD = 60; // 進み具合は、前回の場所から少し先までを優先して探す

const KEY = 'zrv-ors-key', TOLL = 'zrv-ors-notoll';
const load = (k) => { try { return localStorage.getItem(k) ?? ''; } catch { return ''; } };
const save = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* 今回だけ使う */ } };

const MESSAGE = { 401: 'キーが正しくありません', 403: 'キーが正しくありません', 429: '回数の上限に達しました', 404: '近くに道が見つかりません' };
export async function fetchRoute(from, to, key, { avoidTolls = false } = {}) {
  const at = (p) => [Number(p.lon.toFixed(5)), Number(p.lat.toFixed(5))];
  const body = { coordinates: [at(from), at(to)], instructions: true };
  if (avoidTolls) body.options = { avoid_features: ['tollways'] };
  let res;
  try {
    res = await fetch(API, { method: 'POST', headers: { Authorization: key, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  } catch { throw Object.assign(new Error('ルートのサービスにつながりません'), { status: 0 }); }
  if (!res.ok) throw Object.assign(new Error(MESSAGE[res.status] ?? `ルートを計算できません（${res.status}）`), { status: res.status });
  const f = (await res.json())?.features?.[0], points = f?.geometry?.coordinates;
  if (!(points?.length > 1)) throw Object.assign(new Error('ルートが見つかりません'), { status: 404 });
  const route = track(points, f.properties?.summary ?? {});
  return { ...route, turns: turnsFrom(f.properties?.segments?.[0]?.steps, route.run) };
}

// 始点からの距離を付ける
export function track(points, { distance, duration } = {}) {
  const run = [0];
  for (let i = 1; i < points.length; i++) run.push(run[i - 1] + toward({ lon: points[i - 1][0], lat: points[i - 1][1] }, { lon: points[i][0], lat: points[i][1] }).m);
  return { points, run, meters: distance ?? run.at(-1), seconds: duration ?? null };
}

// 道の上でいちばん近い場所。from: 前回の番号
export function nearest({ points, run }, at, from = 0) {
  const kx = 111320 * Math.cos((at.lat * Math.PI) / 180), ky = 111320;
  const look = (a, b) => {
    let best = { off: Infinity };
    for (let i = a; i < b; i++) {
      const x = (points[i][0] - at.lon) * kx, y = (points[i][1] - at.lat) * ky;
      const dx = (points[i + 1][0] - points[i][0]) * kx, dy = (points[i + 1][1] - points[i][1]) * ky;
      const len = dx * dx + dy * dy, t = len ? Math.max(0, Math.min(1, -(x * dx + y * dy) / len)) : 0;
      const off = Math.hypot(x + t * dx, y + t * dy);
      if (off < best.off) best = { off, index: i, gone: run[i] + t * (run[i + 1] - run[i]) };
    }
    return best;
  };
  const last = points.length - 1;
  const near = look(Math.max(0, from - 5), Math.min(last, from + AHEAD));
  return near.off < OFF_M ? near : look(0, last);
}

export class RouteGuide {
  // changed: (道の点の列か null) => {}
  constructor(changed) {
    this.changed = changed;
    this.key = load(KEY);
    this.avoidTolls = load(TOLL) === 'on';
    this.set(null);
  }

  setKey(key) { this.key = key; save(KEY, key); this.set(this.dest); }

  setAvoidTolls(on) { this.avoidTolls = on; save(TOLL, on ? 'on' : ''); this.set(this.dest); }

  set(dest) {
    this.dest = dest;
    this.route = null;
    this.problem = '';
    this.turn = (this.turn ?? 0) + 1; // 前の問い合わせの結果を捨てる
    this.busy = false;
    this.askAt = -Infinity;
    this.offAt = null;
    this.index = 0;
    this.arrived = false;
    this.changed(null);
  }

  async #ask(at, now) {
    const turn = this.turn;
    this.busy = true;
    this.askAt = now + AGAIN_MS;
    try {
      const route = await fetchRoute(at, this.dest, this.key, { avoidTolls: this.avoidTolls });
      if (turn !== this.turn) return;
      Object.assign(this, { route, index: 0, offAt: null, problem: '' });
      this.changed(route.points);
    } catch (e) {
      if (turn !== this.turn) return;
      this.problem = e.message;
      // キーの間違いや道のない場所は、設定を変えるまで尋ね直さない
      this.askAt = [401, 403, 404].includes(e.status) ? Infinity : now + RETRY_MS;
    }
    this.busy = false;
  }

  // at: 現在地。残りの距離（m）と時間（秒）、次の曲がり角を返す。道がなければ null
  update(at, now = Date.now(), again = true) {
    if (!this.dest || !this.key || !at) return null;
    if (toward(at, this.dest).m < NEAR_M) this.arrived = true;
    if (!this.route) {
      if (!this.busy && !this.arrived && now >= this.askAt) this.#ask(at, now);
      return null;
    }
    const hit = nearest(this.route, at, this.index);
    if (hit.off < OFF_M) { this.offAt = null; this.index = hit.index; } else if (!at.lost) this.offAt ??= now;
    if (again && !this.arrived && !this.busy && this.offAt != null && now - this.offAt > OFF_MS && now >= this.askAt) this.#ask(at, now);
    const left = Math.max(0, 1 - hit.gone / (this.route.run.at(-1) || 1));
    const off = hit.off >= OFF_M;
    return { next: off || this.arrived ? null : nextTurn(this.route.turns, hit.gone), gone: hit.gone, m: this.route.meters * left, s: this.route.seconds == null ? null : this.route.seconds * left, off };
  }
}
export const minutesText = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m}分` : `${Math.floor(m / 60)}時間${m % 60}分`; };
