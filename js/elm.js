// ELM327との会話と、CAN応答の組み立て
import { PIDS, hex2 } from './pids.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 読み取り以外を車に送らないための制限（Mode 01 = 現在値の読み取りのみ）。
// ATで始まるものはユニット自身の設定で、車には送られない
const ALLOWED = /^(ATZ|ATI|ATE0|ATL0|ATS0|ATH1|ATAT1|ATDPN|ATSP[0-9A]|ATCAF0|ATCSM1|ATC[MF]000|ATCRA[0-9A-F]{3}|ATSH(7DF|7E[0-7]|DB33F1|DA[0-9A-F]{2}F1)|01([0-9A-F]{2}){1,6})$/;

export class ElmSession {
  constructor(transport, log = () => {}) {
    this.transport = transport;
    this.log = log;
    this.buffer = '';
    this.pending = null;
    this.tail = Promise.resolve();
    transport.onData = (text) => this.#receive(text);
  }

  #receive(text) {
    this.buffer += text.replace(/\0/g, '');
    const end = this.buffer.indexOf('>');
    if (end < 0) return;
    const reply = this.buffer.slice(0, end);
    this.buffer = this.buffer.slice(end + 1);
    const p = this.pending;
    this.pending = null;
    p?.resolve(reply);
  }

  // 同時に1つだけ送る
  command(cmd, timeout = 3000) {
    if (!ALLOWED.test(cmd)) return Promise.reject(new Error(`許可されていないコマンド: ${cmd}`));
    const run = this.tail.then(() => this.#exchange(cmd, timeout));
    this.tail = run.catch(() => {});
    return run;
  }

  // 流れている通信を ms の間だけ聞く。車には何も送らない
  monitor(ms) {
    const run = this.tail.then(() => this.#listen(ms));
    this.tail = run.catch(() => {});
    return run;
  }

  async #listen(ms) {
    const until = Date.now() + ms;
    let out = '';
    while (Date.now() < until) {
      const began = Date.now();
      this.buffer = '';
      const ended = new Promise((resolve) => { this.pending = { resolve }; });
      await this.transport.write('ATMA\r');
      // バッファがあふれると途中で終わるので、時間まで聞き直す
      let text = await Promise.race([ended, sleep(until - Date.now()).then(() => null)]);
      if (text === null) {
        await this.transport.write(' '); // 1文字送ると止まる
        text = await Promise.race([ended, sleep(2000).then(() => null)]);
        if (text === null) { this.pending = null; throw new Error('受信を止められませんでした'); }
      }
      out += `${text}\n`;
      if (Date.now() - began < 50) await sleep(50);
    }
    this.log(`> ATMA (${ms}ms) ${out.split(/[\r\n]+/).filter(Boolean).length}行`);
    return out;
  }

  async #exchange(cmd, timeout) {
    this.buffer = '';
    const began = Date.now();
    let timer;
    const reply = new Promise((resolve, reject) => {
      this.pending = { resolve };
      timer = setTimeout(() => {
        this.pending = null;
        reject(new Error(`応答なし: ${cmd}`));
      }, timeout);
    });
    reply.catch(() => {});
    try {
      await this.transport.write(`${cmd}\r`);
      const lines = (await reply).split(/[\r\n]+/).map((l) => l.trim()).filter((l) => l && l !== cmd);
      this.log(`> ${cmd} (${Date.now() - began}ms)\n${lines.join('\n')}`);
      return lines;
    } catch (e) {
      this.log(`> ${cmd}\n!! ${e.message}`);
      await sleep(300); // 遅れて届く応答が次のコマンドに混ざるのを防ぐ
      throw e;
    } finally {
      clearTimeout(timer);
      this.pending = null;
    }
  }
}

// 応答行 → [{ ecu, bytes }]。複数フレームの応答（ISO-TP）も組み立てる
export function parseMessages(lines) {
  const open = new Map();
  const out = [];
  for (const line of lines) {
    const m = line.replace(/\s/g, '').toUpperCase().match(/^(18DAF1[0-9A-F]{2}|7E[89A-F])((?:[0-9A-F]{2})+)$/);
    if (!m) continue;
    const ecu = m[1];
    const b = m[2].match(/../g).map((h) => parseInt(h, 16));
    const kind = b[0] >> 4;
    if (kind === 0) {
      const len = b[0] & 15;
      if (len && b.length > len) out.push({ ecu, bytes: b.slice(1, 1 + len) });
    } else if (kind === 1) {
      open.set(ecu, { len: (b[0] & 15) * 256 + b[1], bytes: b.slice(2), next: 1 });
    } else if (kind === 2) {
      const o = open.get(ecu);
      if (!o) continue;
      if ((b[0] & 15) !== o.next) { open.delete(ecu); continue; } // 欠落した応答は使わない
      o.next = (o.next + 1) & 15;
      o.bytes.push(...b.slice(1));
      if (o.bytes.length >= o.len) {
        out.push({ ecu, bytes: o.bytes.slice(0, o.len) });
        open.delete(ecu);
      }
    }
  }
  return out;
}

// 1回で複数項目を尋ねた応答を PID ごとに分ける
export function splitPids(bytes) {
  const out = new Map();
  if (bytes[0] !== 0x41) return out;
  let i = 1;
  while (i < bytes.length) {
    const def = PIDS[bytes[i]];
    if (!def || i + 1 + def.len > bytes.length) break;
    out.set(bytes[i], bytes.slice(i + 1, i + 1 + def.len));
    i += 1 + def.len;
  }
  return out;
}

const physicalHeader = (ecu) =>
  ecu.length === 8 ? `DA${ecu.slice(6)}F1` : `7E${(parseInt(ecu[2], 16) - 8).toString(16)}`;

export class Obd {
  constructor(session) {
    this.elm = session;
    this.byEcu = new Map(); // ECU → 対応PIDのSet
    this.supported = new Set();
    this.routes = []; // [{ header, pids }] 項目ごとの問い合わせ先
    this.header = null;
    this.batch = false;
    this.maxBatch = 6;
  }

  async init() {
    await this.elm.command('ATZ', 6000);
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATAT1']) await this.elm.command(c);
    // Hondaに多い29bit CAN → 11bit CAN → 自動判定 の順
    for (const [proto, timeout] of [['7', 6000], ['6', 6000], ['0', 20000]]) {
      await this.elm.command(`ATSP${proto}`);
      const msgs = await this.#ask('0100', timeout);
      if (msgs.length) { await this.#scan(msgs); return; }
    }
    throw new Error('車両から応答がありません。車の電源（POWER）が入っているか確認してください');
  }

  async #ask(cmd, timeout) {
    return parseMessages(await this.elm.command(cmd, timeout));
  }

  async #scan(first) {
    let msgs = first;
    for (let base = 0; ; base += 0x20) {
      let more = false;
      for (const { ecu, bytes } of msgs) {
        if (bytes[0] !== 0x41 || bytes[1] !== base || bytes.length < 6) continue;
        const set = this.byEcu.get(ecu) ?? new Set();
        this.byEcu.set(ecu, set);
        for (let i = 0; i < 32; i++) {
          if (!(bytes[2 + (i >> 3)] & (0x80 >> (i & 7)))) continue;
          const pid = base + i + 1;
          if (pid % 0x20 === 0) more = true;
          else { set.add(pid); this.supported.add(pid); }
        }
      }
      if (!more || base >= 0xc0) return;
      msgs = await this.#ask(`01${hex2(base + 0x20)}`);
    }
  }

  get #functional() {
    return [...this.byEcu.keys()][0].length === 8 ? 'DB33F1' : '7DF';
  }

  async #to(header) {
    if (this.header === header) return;
    this.header = null;
    await this.elm.command(`ATSH${header}`);
    this.header = header;
  }

  // 全ECUに尋ねると返事が多すぎてユニットのバッファがあふれるため、
  // 必要な項目を持つ最少のECUを選び、個別に尋ねる
  async optimize(pids) {
    const want = new Set(pids.filter((p) => this.supported.has(p)));
    if (!want.size) return;
    const rest = new Set(want);
    this.routes = [];
    while (rest.size) {
      const covers = [...this.byEcu].map(([ecu, set]) => ({ ecu, pids: [...rest].filter((p) => set.has(p)) }));
      const best = covers.reduce((a, b) => (b.pids.length > a.pids.length ? b : a));
      this.routes.push({ header: physicalHeader(best.ecu).toUpperCase(), pids: best.pids });
      for (const p of best.pids) rest.delete(p);
    }
    this.batch = false;
    for (const r of this.routes) {
      if ((await this.read([r.pids[0]]).catch(() => new Map())).size) continue;
      // 個別の問い合わせに答えないECUがあれば、全ECUに少しずつ尋ねる
      this.routes = [{ header: this.#functional, pids: [...want] }];
      this.maxBatch = 3;
      break;
    }
    const wide = this.routes.find((r) => r.pids.length > 1);
    if (wide) {
      const probe = wide.pids.slice(0, this.maxBatch);
      this.batch = true;
      const got = await this.read(probe).catch(() => new Map());
      this.batch = probe.every((p) => got.has(p));
    }
  }

  // → Map(pid → バイト列)
  async read(pids) {
    const out = new Map();
    const step = this.batch ? this.maxBatch : 1;
    // 今の問い合わせ先から始めて、切り替えの回数を減らす
    const order = [...this.routes].sort((a, b) => (b.header === this.header) - (a.header === this.header));
    for (const r of order) {
      const mine = pids.filter((p) => r.pids.includes(p));
      for (let i = 0; i < mine.length; i += step) {
        const group = mine.slice(i, i + step);
        await this.#to(r.header);
        for (const { bytes } of await this.#ask(`01${group.map(hex2).join('')}`)) {
          for (const [pid, data] of splitPids(bytes)) {
            if (group.includes(pid) && !out.has(pid)) out.set(pid, data);
          }
        }
      }
    }
    return out;
  }

  // 診断用: 生の応答をそのまま返す
  async readRaw(pid) {
    await this.#to(this.#functional);
    const m = (await this.#ask(`01${hex2(pid)}`)).find((x) => x.bytes[0] === 0x41 && x.bytes[1] === pid);
    return m ? m.bytes.slice(2) : null;
  }
}
