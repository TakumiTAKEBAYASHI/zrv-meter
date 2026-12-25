// 車なしで試すための仮想ユニット。実機と同じ通信経路を通す
import { PIDS, hex2 } from './pids.js';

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

// デモ用のランプ。速度やカーブの動きに合わせてある
export function demoLamps(ms) {
  const s = (ms / 1000) % 40;
  const lights = s >= 4;
  return { tail: lights, head: lights, high: s >= 10 && s < 14, right: s >= 14.5 && s < 18.5, left: s >= 19 && s < 22.5, brake: s >= 26 };
}

export class DemoTransport {
  constructor({ latency = 45, batch = true, bits = 29, physical = true, omit = [], extra = [], car = demoCar, broadcast = false } = {}) {
    Object.assign(this, { latency, batch, bits, physical, car, broadcast });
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
    if (this.monitor) { // 受信中は、どの文字が来ても止まる
      clearInterval(this.monitor);
      this.monitor = null;
      setTimeout(() => this.onData('\rSTOPPED\r\r>'), 5);
      return;
    }
    if (!cmd) return;
    if (cmd === 'ATMA') {
      this.monitor = setInterval(() => {
        if (this.broadcast && this.proto === '6') for (const line of this.#traffic()) this.onData(`${line}\r`);
      }, 25);
      return;
    }
    setTimeout(() => {
      const reply = `${this.#reply(cmd)}\r\r>`;
      for (let i = 0; i < reply.length; i += 20) this.onData(reply.slice(i, i + 20));
    }, this.latency);
  }

  close() { clearInterval(this.monitor); }

  // テスト用に流す車内通信。this.lamp が操作中のもの
  #traffic() {
    this.count = ((this.count ?? 0) + 1) & 15;
    const on = (name, bit) => (this.lamp === name ? 1 << bit : 0);
    const frames = {
      '17C': [0, 0, 0, 0, on('brake', 0), 0, on('brake', 5), this.count],
      '326': [0, 0, 0, on('right', 3) | on('left', 2), 0, 0, 0, this.count],
      '374': [0, 0, 0, 0, 0, 0, on('head', 6) | on('high', 6), this.count],
      '158': [this.count * 16, 0, 0, 0, 0, 0, 0, 0],
    };
    return Object.entries(frames).filter(([id]) => !this.filter || this.filter === id).map(([id, b]) => id + b.map(hex2).join(''));
  }

  #reply(cmd) {
    if (cmd === 'ATZ') { this.header = null; return 'ELM327 v1.5'; }
    if (cmd.startsWith('ATSP')) { this.proto = cmd[4]; return 'OK'; }
    if (cmd.startsWith('ATCRA')) { this.filter = cmd.slice(5); return 'OK'; }
    if (cmd === 'ATCM000') { this.filter = null; return 'OK'; }
    if (cmd.startsWith('ATSH')) { this.header = cmd.slice(4); return 'OK'; }
    if (cmd.startsWith('AT')) return 'OK';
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

  #data(pid, list) {
    if (pid % 0x20 === 0) {
      const b = [0, 0, 0, 0];
      const set = (n) => { b[(n - 1) >> 3] |= 0x80 >> ((n - 1) & 7); };
      for (const p of list) if (p > pid && p < pid + 0x20) set(p - pid);
      if (list.some((p) => p > pid + 0x20)) set(0x20);
      return b.some(Boolean) ? [pid, ...b] : [];
    }
    if (!list.includes(pid)) return [];
    const c = this.car((Date.now() - this.start) / 1000);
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
