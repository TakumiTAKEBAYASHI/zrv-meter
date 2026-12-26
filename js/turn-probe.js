// ウインカーの読み取り方を探す。「ランプを調べる」で見つからなかったので、返事をするコンピューターをすべて探し、
// 項目の番号を飛び飛びに尋ねて、返事のあった所だけ周りも調べる。モード22（読み取り）だけを使う。
// 先にハザードで変わる項目へ絞り、左右はそこだけを続けて読む
import { LAMP_STEPS, LampProbe } from './lamp-probe.js';

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const hex2 = (n) => hex4(n).slice(2);
// この調査の間だけ許す番号。車台番号などのある F000 台は含めない
export const WIDE_DID = /^22[2-8][0-9A-F]{3}$/;
const SKIP = new Set(['01', '10', 'EF', 'F1']); // 走行用のコンピューター、まとめて呼ぶ宛先、この機器自身
const LOWS = [0x00, 0x01, 0x02, 0x10, 0x20];
const PAGES = Array.from({ length: 0x70 }, (_, i) => 0x20 + i);
const AROUND = 0x80; // 返事のあった番号の上2桁ごとに、下2桁を 00〜7F まで調べる
// ほかのホンダ車の公開データにある番号（OBDb）
const KNOWN = { 26: ['6001', '6010'], 30: ['3004', '3008'], '2A': ['4201'], 40: ['40E5', '4124', '4149', '416C', '434F', '448F', '5005'] };
// 「ランプを調べる」で調べ終えた所
const DONE = new Set(['28 40', '60 70', '53 80']);
const SPAN = 1000; // 点滅（1周期 およそ0.7秒）の両方の瞬間に当たるよう、項目ごとにこの時間（ms）以上にわたって読む
const GROUP = 4; // 待ち時間を無駄にしないよう、この数の項目を交互に読む
const PACE = 50; // 同じ瞬間ばかり読まないための、1巡の最短時間（ms）
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

export const TURN_STEPS = [
  LAMP_STEPS.find((s) => s.id === 'off'),
  { id: 'hazard', name: 'ハザード', ask: 'ハザードをつけて' },
  { id: 'off2', name: '消灯2', ask: 'ハザードを消して' },
  LAMP_STEPS.find((s) => s.id === 'left'),
  LAMP_STEPS.find((s) => s.id === 'right'),
];

export class TurnProbe extends LampProbe {
  constructor(readDid, stopped, { span = SPAN } = {}) {
    super(readDid, stopped);
    this.span = span;
    this.steps = TURN_STEPS;
    this.alive = [];
  }

  // ハザードで変わる項目がなければ、左右は調べなくてよい
  get finished() { return this.samples.at(-1)?.range === 'off2' && !this.found.length ? 'ハザードで変わる項目が見つからなかったので、ここで終わりです。' : ''; }

  async #scan(progress) {
    const found = new Map();
    let count = 0;
    const ask = async (ecu, did) => {
      if (count++ % 24 === 0) await this.check();
      const bytes = await this.readDid(ecu, did);
      if (bytes) found.set(`${ecu} ${did}`, { ecu, did });
      return bytes;
    };
    for (let n = 0; n < 256; n++) {
      const ecu = hex2(n);
      if (n % 8 === 0) progress(`1/2 コンピューターを探しています… ${Math.floor((n / 256) * 100)}%（${this.alive.length}個）`);
      if (!SKIP.has(ecu) && await ask(ecu, '2000') !== undefined) this.alive.push(ecu);
    }
    for (const [i, ecu] of this.alive.entries()) {
      const show = (part) => progress(`2/2 項目を探しています… ${i + 1}/${this.alive.length}個目 ${Math.floor(part * 100)}%（${found.size}件）`);
      const hits = new Set();
      let silent = 0;
      const look = async (did) => {
        const bytes = await ask(ecu, did);
        silent = bytes === undefined ? silent + 1 : 0;
        if (bytes) hits.add(did.slice(0, 2));
      };
      for (const did of KNOWN[ecu] ?? []) await look(did);
      for (const [k, page] of PAGES.entries()) {
        if (k % 8 === 0) show((k / PAGES.length) * 0.7);
        if (DONE.has(`${ecu} ${hex2(page)}`)) continue;
        for (const low of LOWS) if (silent < 4) await look(hex4(page * 256 + low));
      }
      let done = 0;
      for (const page of [...hits]) {
        show(0.7 + (0.3 * done++) / hits.size);
        for (let low = 0; low < AROUND; low++) if (!LOWS.includes(low) && silent < 4) await look(page + hex2(low));
      }
    }
    this.found = [...found.values()];
  }

  async read(id, progress = () => {}) {
    await this.check();
    if (!this.found) await this.#scan(progress);
    const blinks = !id.startsWith('off');
    const values = new Map();
    for (let i = 0; i < this.found.length; i += GROUP) {
      if (i % 8 === 0) { progress(`読んでいます… ${Math.floor((i / this.found.length) * 100)}%`); await this.check(); }
      const group = this.found.slice(i, i + GROUP);
      const start = performance.now();
      for (let round = 0; round < (blinks ? 4 : 2) || (blinks && performance.now() - start < this.span); round++) {
        const from = performance.now();
        for (const { ecu, did } of group) {
          const bytes = await this.readDid(ecu, did);
          if (!bytes) continue;
          const key = `${ecu} ${did}`;
          if (!values.has(key)) values.set(key, []);
          values.get(key).push(bytes);
        }
        const spare = PACE - (performance.now() - from);
        if (blinks && this.span && spare > 0) await wait(spare);
      }
    }
    await this.check();
    this.samples.push({ range: id, values });
    if (id === 'off2') {
      this.answered = this.found.length;
      const moved = new Set(this.changes().map((c) => `${c.ecu} ${c.did}`));
      this.found = this.found.filter((f) => moved.has(`${f.ecu} ${f.did}`));
    }
  }

  // ハザードと、左右の片方だけで変わるものを先に
  changes() {
    const doubt = ({ how }) => {
      const on = new Set(how.map((h) => h.step));
      return (on.has('hazard') ? 0 : 2) + (on.has('left') !== on.has('right') ? 0 : 1);
    };
    return super.changes().sort((a, b) => doubt(a) - doubt(b));
  }

  report(full = false) {
    return `返事のあったコンピューター: ${this.alive.join(' ') || 'なし'}（答えた項目 ${this.answered ?? this.found?.length ?? 0}件）\n${super.report(full)}`;
  }
}
