// 車なしで試すための仮想ユニット。実機と同じ通信経路を通す
import { hex2 } from './pids.js';

const w16 = (n) => { const v = Math.round(n) & 0xffff; return [v >> 8, v & 255]; };
const pct = (n) => [Math.round((n * 255) / 100)];

// 40秒周期: EV発進 → エンジン加速 → 巡航 → 回生減速 → 停車
export function demoCar(t) {
  const s = t % 40;
  const ramp = (a, b, x, y) => x + ((y - x) * (s - a)) / (b - a);
  let speed, rpm = 0, torque = 0, kw;
  if (s < 8) { speed = ramp(0, 8, 0, 35); kw = ramp(0, 8, 4, 18); }
  else if (s < 18) { speed = ramp(8, 18, 35, 98); rpm = ramp(8, 18, 1800, 4600); torque = ramp(8, 18, 55, 88); kw = ramp(8, 18, 34, 22); }
  else if (s < 26) { speed = 98 + Math.sin(s); rpm = 2100; torque = 48; kw = -5 + 3 * Math.sin(s * 2); }
  else if (s < 36) { speed = ramp(26, 36, 98, 0); kw = ramp(26, 36, -46, -3); }
  else { speed = 0; kw = 0.6; }
  return { speed, rpm, torque, kw, soc: 52 + 9 * Math.cos((t / 40) * 2 * Math.PI), coolant: 82 };
}

export class DemoTransport {
  constructor({ latency = 45, batch = true, bits = 29, omit = [], extra = [], car = demoCar } = {}) {
    Object.assign(this, { latency, batch, bits, car });
    this.onData = () => {};
    this.start = Date.now();
    this.header = null;
    const all = [0x04, 0x05, 0x0c, 0x0d, 0x0f, 0x11, 0x2f, 0x42, 0x46, 0x49, 0x5b, 0x62, 0x63, 0x9a];
    const main = [...all.filter((p) => !omit.includes(p)), ...extra];
    this.ecus = bits === 29
      ? { '18DAF10E': [0x0c, 0x0d], '18DAF101': main }
      : { '7E9': [0x0c, 0x0d], '7E8': main };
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
    if (this.proto !== '0' && this.proto !== (this.bits === 29 ? '7' : '6')) return 'NO DATA';
    const pids = cmd.slice(2).match(/../g).map((h) => parseInt(h, 16));
    if (pids.length > 1 && !this.batch) return '?';
    const target = { DA01F1: '18DAF101', DA0EF1: '18DAF10E', '7E0': '7E8', '7E1': '7E9' }[this.header];
    const lines = [];
    for (const [ecu, list] of Object.entries(this.ecus)) {
      if (target && target !== ecu) continue;
      const body = pids.flatMap((p) => this.#data(p, list));
      if (body.length) lines.push(...this.#frames(ecu, [0x41, ...body]));
    }
    return lines.length ? lines.join('\r') : 'NO DATA';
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
    const volts = 252 - c.kw * 0.2;
    const d = {
      0x04: () => pct(c.torque), 0x05: () => [c.coolant + 40], 0x0c: () => w16(c.rpm * 4),
      0x0d: () => [Math.round(c.speed)], 0x0f: () => [58], 0x11: () => pct(c.torque * 0.8),
      0x10: () => w16(c.maf * 100), 0x34: () => [...w16(Math.min(65535, c.lambda * 32768)), 128, 0],
      0x2f: () => pct(64), 0x42: () => w16(14100), 0x46: () => [48], 0x49: () => pct(20 + c.torque * 0.6),
      0x5b: () => pct(c.soc), 0x62: () => [Math.round(c.torque) + 125], 0x63: () => w16(182),
      0x9a: () => [7, 0, ...w16(volts * 64), ...w16((c.kw * 10000) / volts)],
    }[pid]();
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
