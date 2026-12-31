// ELM327との会話と、CAN応答の組み立て
import { BRAKE, BRAKE_AT, LIGHT, LIGHT_AT, ODO, ODO_AT, PIDS, RANGE, RANGE_AT, REACH, REACH_AT, hex2 } from './pids.js';
import { ALLOWED_DIDS } from './shift-probe.js';
import { LAMP_DIDS } from './lamp-probe.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 読み取り以外を車に送らないための制限（Mode 01 = 現在値の読み取り）。
// ホンダ独自の項目の読み取り（Mode 22）は、シフトレンジと、レンジやランプを調べる候補に限る。
// ATで始まるものはユニット自身の設定で、車には送られない
const ALLOWED = /^(ATZ|ATI|ATE0|ATL0|ATS0|ATH1|ATAT1|ATDPN|ATSP[0-9A]|ATSH(7DF|7E[0-7]|DB33F1|DBEFF1|DA[0-9A-F]{2}F1)|01([0-9A-F]{2}){1,6})$/;

const allowed = (cmd) => ALLOWED.test(cmd) || (/^22[0-9A-F]{4}$/.test(cmd) && (ALLOWED_DIDS.has(cmd.slice(2)) || LAMP_DIDS.has(cmd.slice(2))));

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
    if (p && !p.accept(reply)) { this.log(`（古い応答を読み捨て）${reply.trim().slice(0, 24)}`); this.#receive(''); return; }
    this.pending = null;
    p?.resolve(reply);
  }

  // 同時に1つだけ送る
  command(cmd, timeout = 3000) {
    if (!allowed(cmd)) return Promise.reject(new Error(`許可されていないコマンド: ${cmd}`));
    const run = this.tail.then(() => this.#exchange(cmd, timeout));
    this.tail = run.catch(() => {});
    return run;
  }

  // ユニットを初期化する。切断前の古い応答が溜まっていることがあるので、名乗りが返るまで読み捨てる
  async reset(timeout = 3000) {
    const isBanner = (reply) => /ELM|OBD/i.test(reply);
    const run = this.tail.then(() => this.#exchange('ATZ', timeout, isBanner)
      .catch(() => this.#exchange('ATZ', timeout, isBanner))); // 処理中だと読み飛ばされるので、もう一度だけ送る
    this.tail = run.catch(() => {});
    return run;
  }

  // ユニットの設定。OKが返らなければ、残りの応答が落ち着くのを待ってもう一度だけ送る
  async set(cmd) {
    const lines = await this.command(cmd);
    if (lines.includes('OK')) return lines;
    await sleep(300);
    return this.command(cmd);
  }

  async #exchange(cmd, timeout, accept = () => true) {
    this.buffer = '';
    const began = Date.now();
    let timer;
    const reply = new Promise((resolve, reject) => {
      this.pending = { resolve, accept };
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
    await this.elm.reset();
    for (const c of ['ATE0', 'ATL0', 'ATS0', 'ATH1', 'ATAT1']) await this.elm.set(c);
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

  // ホンダ独自の項目を1つ読む。→ バイト列 / null（この項目はない）/ undefined（返事がない）
  async readDid(ecu, did) {
    const group = ecu === 'EF'; // まとめて呼ぶ宛先。返事は別の番号（01 など）から来て、ない項目には返事がない
    await this.#to(group ? 'DBEFF1' : `DA${ecu}F1`);
    const msgs = (await this.#ask(`22${did}`)).filter((m) => group || m.ecu === `18DAF1${ecu}`);
    const hit = msgs.find(({ bytes: b }) => b[0] === 0x62 && hex2(b[1]) + hex2(b[2]) === did);
    return hit ? hit.bytes.slice(3) : msgs.length || group ? null : undefined;
  }

  // シフトレンジの番号。読めなければ null
  async readRange() { return (await this.readBody())?.range ?? null; }

  // シフトレンジとブレーキランプ。1回の応答に両方入っている。読めなければ null
  async readBody() {
    const b = await this.readDid(RANGE_AT.ecu, RANGE_AT.did);
    return b?.[RANGE_AT.byte] == null ? null : { range: b[RANGE_AT.byte], brake: b[BRAKE_AT.byte] & BRAKE_AT.bit ? 1 : 0 };
  }

  // ライトがついていれば1、消えていれば0、読めなければ null
  async readLight() {
    const b = await this.readDid(LIGHT_AT.ecu, LIGHT_AT.did);
    return b?.[LIGHT_AT.byte] == null ? null : b[LIGHT_AT.byte] & LIGHT_AT.bit ? 1 : 0;
  }

  // 総走行距離（km）。読めなければ null
  async readOdo() {
    const b = await this.readDid(ODO_AT.ecu, ODO_AT.did);
    if (!b || b.length < ODO_AT.byte + 3) return null;
    const km = b.slice(ODO_AT.byte, ODO_AT.byte + 3).reduce((n, x) => n * 256 + x, 0);
    return km && km < 1e6 ? km : null; // 0 や FFFFFF は、値が入っていない
  }

  // 航続可能距離（km）。車のメーターが計算した値。読めなければ null
  async readReach() {
    const b = await this.readDid(REACH_AT.ecu, REACH_AT.did);
    if (!b || b.length < REACH_AT.byte + 2) return null;
    const km = b[REACH_AT.byte] * 256 + b[REACH_AT.byte + 1];
    return km < 3000 ? km : null; // FFFF などは、値が入っていない
  }

  // シフトレンジ・ブレーキ・ライト・総走行距離・航続可能距離を読める車なら、対応項目に加える
  async findRange() {
    for (let i = 0; i < 2; i++) {
      if (await this.readRange().catch(() => null) == null) continue;
      this.supported.add(RANGE).add(BRAKE);
      if (await this.readLight().catch(() => null) != null) this.supported.add(LIGHT);
      if (await this.readOdo().catch(() => null) != null) this.supported.add(ODO);
      if (await this.readReach().catch(() => null) != null) this.supported.add(REACH);
      return;
    }
  }

  // 診断用: 生の応答をそのまま返す
  async readRaw(pid) {
    await this.#to(this.#functional);
    const m = (await this.#ask(`01${hex2(pid)}`)).find((x) => x.bytes[0] === 0x41 && x.bytes[1] === pid);
    return m ? m.bytes.slice(2) : null;
  }
}
