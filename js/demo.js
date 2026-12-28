// 車なしで試すための仮想ユニット。実機と同じ通信経路を通す
import { PIDS, RANGE_AT, hex2 } from './pids.js';

const w16 = (n) => { const v = Math.round(n) & 0xffff; return [v >> 8, v & 255]; };
const pct = (n) => [Math.round((n * 255) / 100)];

// 40秒周期: EV発進 → エンジン加速 → 巡航 → 回生減速 → 停車
export function demoCar(t) {
  const s = t % 40;
  const ramp = (a, b, x, y) => x + ((y - x) * (s - a)) / (b - a);
  let speed, rpm = 0, torque = 0, kw;
  if (s < 8) { speed = ramp(0, 8, 0, 35); kw = ramp(0, 8, 4, 18); }
  else if (s < 18) { speed = ramp(8, 18, 35, 98); rpm = ramp(8, 18, 1800, 6700); torque = ramp(8, 18, 55, 80); kw = ramp(8, 18, 34, 22); }
  else if (s < 26) { speed = 98 + Math.sin(s); rpm = 2100; torque = 48; kw = -5 + 3 * Math.sin(s * 2); }
  else if (s < 36) { speed = ramp(26, 36, 98, 0); kw = ramp(26, 36, -46, -3); }
  else { speed = 0; kw = 0.6; }
  return { speed, rpm, torque, kw, soc: 52 + 9 * Math.cos((t / 40) * 2 * Math.PI), coolant: 82 };
}

// 実車（ZR-V e:HEV）で確認したECUごとの対応項目
const ZRV = {
  '18DAF1EF': [0x04, 0x0c, 0x0d, 0x11, 0x42],
  '18DAF107': [0x04, 0x0c, 0x0d, 0x11, 0x1f, 0x42, 0x49, 0x5b],
  '18DAF110': [0x04, 0x0b, 0x0c, 0x0d, 0x11, 0x1f, 0x2f, 0x33, 0x34, 0x42, 0x43, 0x5b, 0x66],
  '18DAF101': [0x04, 0x05, 0x0c, 0x0d, 0x11, 0x1f, 0x42, 0x5b, 0x9a],
  '18DAF102': [0x04, 0x05, 0x0c, 0x0d, 0x11, 0x1f, 0x42],
  '18DAF106': [0x04, 0x05, 0x0c, 0x0d, 0x11, 0x1f, 0x42],
};
const BUFFER_SIZE = 256;

// デモ用のG（速度の変化と、巡航中の左右のカーブ）
export function demoG(ms) {
  const t = ms / 1000;
  const s = t % 40;
  const dt = 0.3;
  const jump = s < dt || s > 40 - dt;
  const long = jump ? 0 : (demoCar(t + dt).speed - demoCar(t - dt).speed) / 3.6 / (2 * dt) / 9.81;
  return { long: long * 1.6, lat: s > 16 && s < 30 ? 0.38 * Math.sin((s - 16) * 0.9) : 0 };
}

// デモ用のGPS。皇居のまわりのおおよその道を、デモの車速で進む
const LOOP = [[35.6777, 139.7528], [35.6757, 139.757], [35.6785, 139.7603], [35.6822, 139.7617], [35.6862, 139.7622], [35.6898, 139.7607], [35.6904, 139.757], [35.6915, 139.7535], [35.6903, 139.7485], [35.6882, 139.7452], [35.6853, 139.7428], [35.682, 139.7436], [35.679, 139.7444], [35.6772, 139.7475]];
const EAST = 111320 * 0.812;
// 点をなめらかにつないだ道と、始点からの距離
const ROAD = LOOP.flatMap((_, i) => {
  const [a, b, c, d] = [-1, 0, 1, 2].map((k) => LOOP[(i + k + LOOP.length) % LOOP.length]);
  return Array.from({ length: 30 }, (_, n) => { const t = n / 30; return [0, 1].map((k) => 0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3)); });
});
const step = (i) => { const a = ROAD[i], b = ROAD[(i + 1) % ROAD.length]; return Math.hypot((b[0] - a[0]) * 111320, (b[1] - a[1]) * EAST); };
const LENGTH = ROAD.reduce((s, _, i) => s + step(i), 0);
function onRoad(s) {
  let left = ((s % LENGTH) + LENGTH) % LENGTH, i = 0;
  while (left > step(i)) { left -= step(i); i = (i + 1) % ROAD.length; }
  const a = ROAD[i], b = ROAD[(i + 1) % ROAD.length], k = left / step(i);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
}
// カメラのナビをデモで見るための道。1周の少し手前を目的地とし、大きく曲がるところを案内する
export function demoRoute() {
  const n = ROAD.length - 25, points = ROAD.slice(0, n).map(([lat, lon]) => [lon, lat]), run = [0];
  for (let i = 1; i < n; i++) run.push(run[i - 1] + step(i - 1));
  const face = (i) => Math.atan2((ROAD[i + 1][1] - ROAD[i][1]) * EAST, (ROAD[i + 1][0] - ROAD[i][0]) * 111320);
  const turns = LOOP.flatMap((_, k) => {
    const i = k * 30;
    if (i < 15 || i + 15 >= n) return [];
    const d = face(i + 14) - face(i - 15), deg = (Math.atan2(Math.sin(d), Math.cos(d)) * 180) / Math.PI;
    if (Math.abs(deg) < 25) return [];
    const right = deg > 0, sharp = Math.abs(deg) > 50;
    return [{ at: run[i], shape: (right ? 1 : -1) * (sharp ? 90 : 45), text: sharp ? (right ? '右折' : '左折') : right ? '斜め右へ' : '斜め左へ', name: 'デモの道' }];
  });
  turns.push({ at: run[n - 1], shape: 'goal', text: '目的地', name: '' });
  return { points, run, meters: run[n - 1], seconds: run[n - 1] / 11, turns };
}

export class DemoGps {
  constructor() { this.t = 0; this.gone = 0; }
  #go(ms) { for (; this.t < ms / 1000; this.t += 0.1) this.gone += demoCar(this.t).speed / 36; }
  // 本当の位置
  truth(ms) {
    this.#go(ms);
    const [latitude, longitude] = onRoad(this.gone);
    return { latitude, longitude };
  }
  // 測位した位置。50〜85秒はトンネル（測位なし）、125〜160秒はビル街（反射でずれる）
  at(ms) {
    const s = ms / 1000, p = this.truth(ms);
    if (s >= 50 && s < 85) return null;
    const off = s >= 125 && s < 160 ? 35 : 2;
    return { latitude: p.latitude + (off * Math.sin(s * 0.9)) / 111320, longitude: p.longitude + (off * Math.cos(s * 0.37)) / EAST, accuracy: off > 2 ? 25 : 5 };
  }
  // 上から見た回転の速さ（度/秒、左回りが正）
  turn(ms) {
    this.#go(ms);
    const face = (s) => { const a = onRoad(s - 6), b = onRoad(s + 6); return Math.atan2((b[1] - a[1]) * EAST, (b[0] - a[0]) * 111320); };
    const d = face(this.gone + 5) - face(this.gone - 5);
    const rate = (-Math.atan2(Math.sin(d), Math.cos(d)) * 180) / Math.PI / 10 * (demoCar(ms / 1000).speed / 3.6);
    return [rate, 0];
  }
}

// デモ用のランプ。速度やカーブの動きに合わせてある
export function demoLamps(ms) {
  const s = (ms / 1000) % 40;
  const lights = s >= 4;
  return { tail: lights, head: lights, high: s >= 10 && s < 14, right: s >= 14.5 && s < 18.5, left: s >= 19 && s < 22.5, brake: s >= 26 };
}

// デモ用のタイヤ。走ると少し温まる。右後は警告の見本として、周期の後半だけ下がる
export function demoTires(ms) {
  const s = ms / 1000;
  const warm = Math.min(1, s / 120);
  const tire = (kPa, temp) => ({ kPa: kPa + 10 * warm, temp: temp + 14 * warm });
  return { fl: tire(235, 21), fr: tire(235, 22), rl: tire(230, 20), rr: tire(s % 40 >= 24 ? 170 : 230, 20) };
}

export class DemoTransport {
  constructor({ latency = 45, batch = true, bits = 29, physical = true, omit = [], extra = [], car = demoCar } = {}) {
    Object.assign(this, { latency, batch, bits, physical, car });
    this.onData = () => {};
    this.start = Date.now();
    this.header = null;
    const ecus = bits === 29 ? ZRV : { '7E9': [0x0c, 0x0d], '7E8': [0x05, 0x0c, 0x0d, 0x2f, 0x34, 0x5b, 0x66, 0x9a] };
    this.ecus = Object.fromEntries(Object.entries(ecus).map(([ecu, list]) => {
      const more = ecu === '18DAF110' || ecu === '7E8' ? extra : [];
      return [ecu, [...list.filter((p) => !omit.includes(p)), ...more]];
    }));
  }

  async write(text) {
    const cmd = text.trim();
    setTimeout(() => {
      const reply = `${this.#reply(cmd)}\r\r>`;
      for (let i = 0; i < reply.length; i += 20) this.onData(reply.slice(i, i + 20));
    }, this.latency);
  }

  close() {}

  #reply(cmd) {
    if (cmd === 'ATZ') { this.header = null; return 'ELM327 v1.5'; }
    if (cmd.startsWith('ATSP')) { this.proto = cmd[4]; return 'OK'; }
    if (cmd.startsWith('ATSH')) { this.header = cmd.slice(4); return 'OK'; }
    if (cmd.startsWith('AT')) return 'OK';
    if (cmd.startsWith('22')) return this.#did(cmd.slice(2));
    if (this.proto !== '0' && this.proto !== (this.bits === 29 ? '7' : '6')) return 'NO DATA';
    const pids = cmd.slice(2).match(/../g).map((h) => parseInt(h, 16));
    if (pids.length > 1 && !this.batch) return '?';
    const h = this.header;
    const target = h?.startsWith('DA') ? `18DAF1${h.slice(2, 4)}` : /^7E/.test(h ?? '') ? `7E${Number(h[2]) + 8}` : null;
    if (target && !this.physical) return 'NO DATA';
    const lines = [];
    for (const [ecu, list] of Object.entries(this.ecus)) {
      if (target && target !== ecu) continue;
      const body = pids.flatMap((p) => this.#data(p, list));
      if (body.length) lines.push(...this.#frames(ecu, [0x41, ...body]));
    }
    const text = lines.join('\r');
    if (text.length > BUFFER_SIZE) return `${text.slice(0, BUFFER_SIZE)}\rBUFFER FULL`;
    return text || 'NO DATA';
  }

  // シフトレンジを調べる機能の練習用。this.range のレンジに入っていることにする
  #did(did) {
    if (this.bits === 29 && this.header === 'DBEFF1') {
      return did === '2001' ? this.#frames('18DAF101', [0x62, 0x20, 0x01, 6, 0x83, 4, 0, 0, 0, 0, 0, 0, 0x37, 0xd2]).join('\r') : 'NO DATA';
    }
    const ecu = `18DAF1${this.header?.slice(2, 4)}`;
    if (this.bits !== 29 || !(this.ecus[ecu] || ecu === '18DAF160' || ecu === '18DAF128')) return 'NO DATA';
    const s = ((Date.now() - this.start) / 1000) % 40;
    const at = this.range?.[0] ?? (s > 37 && s < 39 ? 'P' : 'D');
    const abs = Array(53).fill(0); // 実車と同じ場所にレンジを入れる
    abs[RANGE_AT.byte] = 'PRND'.indexOf(at);
    abs[8] = Math.floor(Math.random() * 256);
    abs[15] = this.lamp === 'brake' ? 1 : 0;
    // メーターのウインカーと ライトは、練習用の仮の場所
    const turn = { left: 0x20, right: 0x10 }[this.lamp] ?? 0;
    const meter = [0xff, (Math.random() < 0.5 ? turn : 0) | (this.lamp === 'light' ? 0x80 : 0)];
    const id = [parseInt(did.slice(0, 2), 16), parseInt(did.slice(2), 16)];
    const body = { '18DAF128 4004': abs, '18DAF160 7033': meter, '18DAF160 7020': Array.from({ length: 53 }, (_, i) => (i === 19 && this.lamp === 'light' ? 0x04 : 0)), '18DAF160 7021': [0x10, at === 'P' ? 0 : 0x80] }[`${ecu} ${did}`];
    return this.#frames(ecu, body ? [0x62, ...id, ...body] : [0x7f, 0x22, 0x31]).join('\r');
  }

  #data(pid, list) {
    if (pid % 0x20 === 0) {
      const b = [0, 0, 0, 0];
      const set = (n) => { b[(n - 1) >> 3] |= 0x80 >> ((n - 1) & 7); };
      for (const p of list) if (p > pid && p < pid + 0x20) set(p - pid);
      if (list.some((p) => p > pid + 0x20)) set(0x20);
      return b.some(Boolean) ? [pid, ...b] : [];
    }
    if (!list.includes(pid)) return [];
    const c = this.car(this.range ? 38 : (Date.now() - this.start) / 1000); // レンジを調べる間は停車
    const maf = c.maf ?? (((c.torque / 100) * 182 * c.rpm) / 9549 / (43.5 * 0.36)) * 14.7;
    const volts = 252 - c.kw * 0.2;
    const d = {
      0x04: () => pct(c.torque), 0x0b: () => [Math.round(c.rpm ? 35 + c.torque * 0.65 : 100)], 0x05: () => [c.coolant + 40], 0x0c: () => w16(c.rpm * 4),
      0x0d: () => [Math.round(c.speed)], 0x0f: () => [58], 0x11: () => pct(c.torque * 0.8),
      0x10: () => w16(maf * 100), 0x66: () => [1, ...w16(maf * 32), 0, 0],
      0x34: () => [...w16(Math.min(65535, (c.lambda ?? 1) * 32768)), 128, 0],
      0x2f: () => pct(64), 0x42: () => w16(14100), 0x46: () => [48], 0x49: () => pct(20 + c.torque * 0.6),
      0x5b: () => pct(c.soc), 0x62: () => [Math.round(c.torque) + 125], 0x63: () => w16(182),
      0x9a: () => [7, 0, ...w16(volts * 64), ...w16((c.kw * 10000) / volts)],
    }[pid]?.() ?? Array(PIDS[pid]?.len ?? 1).fill(0);
    return [pid, ...d];
  }

  #frames(ecu, bytes) {
    const h = (a) => ecu + a.map(hex2).join('');
    const pad = (a) => [...a, ...Array(8 - a.length).fill(0x55)];
    if (bytes.length <= 7) return [h(pad([bytes.length, ...bytes]))];
    const out = [h([0x10 | (bytes.length >> 8), bytes.length & 255, ...bytes.slice(0, 6)])];
    for (let i = 6, n = 1; i < bytes.length; i += 7, n++) out.push(h(pad([0x20 | (n & 15), ...bytes.slice(i, i + 7)])));
    return out;
  }
}
