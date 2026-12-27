// ウインカーの読み取り方を探す。2000〜8FFF を飛び飛びに読んだ調査（2026-12-28）では見つからなかったので、
// 矢印を出しているメーターの番号を抜けなく読み、部品番号から車体のコンピューターも探す。モード22（読み取り）だけを使う。
// 先にハザードで変わる項目へ絞り、左右はそこだけを続けて読む
import { LAMP_STEPS, LampProbe } from './lamp-probe.js';

const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');
const run = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => hex4(from + i));
// 部品番号（車台番号の F190 は読まない）
const NAME_DIDS = ['F181', 'F112'];
// この調査の間だけ許す番号
export const WIDE_DID = /^22([2-8][0-9A-F]{3}|F181|F112)$/;
// 実車で返事のあったコンピューター。走行用の 01・10 は除く
const ECUS = ['02', '06', '07', '0B', '1C', '25', '28', '2A', '30', '53', '60', '70', 'B0', 'B3', 'B6', 'B7', 'D8', 'E5', 'ED'];
const METER = '60';
// 「ランプを調べる」で返事のあった項目。点滅を長めに確かめ直す
const AGAIN = [
  ...['4000', '4001', '4002', '4003', '4004', '4005', '4006', '4007'].map((did) => ['28', did]),
  ...['7000', '7010', '7012', '7020', '7021', '7022', '7028', '7029', '702A', '702B', '70C0', '70C1', '70C2', '70C3', '70C4', '70C5'].map((did) => [METER, did]),
];
const METER_DIDS = run(0x70d0, 0x7fff); // 7000〜70CF は調査済み
const BODY = /^388/; // 車体・電装のコンピューターの部品番号の始まり
const BODY_DIDS = run(0x20, 0x8f).flatMap((page) => run(0, 0x1f).map((low) => page.slice(2) + low.slice(2)));
const SILENT = 12; // これだけ続けて返事がなければ、そのコンピューターはあきらめる
const SPAN = 1000; // 点滅（1周期 およそ0.7秒）の両方の瞬間に当たるよう、項目ごとにこの時間（ms）以上にわたって読む
const GROUP = 4; // 待ち時間を無駄にしないよう、この数の項目を交互に読む
const PACE = 50; // 同じ瞬間ばかり読まないための、1巡の最短時間（ms）
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const text = (bytes) => bytes.map((b) => (b > 32 && b < 127 ? String.fromCharCode(b) : '')).join('');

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
    this.names = new Map(); // コンピューター → 部品番号
    this.covered = []; // どこまで調べたかの記録
  }

  // ハザードで変わる項目がなければ、左右は調べなくてよい
  get finished() { return this.samples.at(-1)?.range === 'off2' && !this.found.length ? 'ハザードで変わる項目が見つからなかったので、ここで終わりです。' : ''; }

  async #scan(progress) {
    const found = new Map();
    let count = 0;
    const ask = async (ecu, did) => {
      if (count++ % 24 === 0) await this.check();
      return this.readDid(ecu, did);
    };
    for (const [i, ecu] of ECUS.entries()) {
      progress(`1/2 部品番号を尋ねています… ${i + 1}/${ECUS.length}個目`);
      for (const did of NAME_DIDS) {
        const bytes = await ask(ecu, did);
        if (bytes === undefined) break;
        if (bytes && text(bytes)) { this.names.set(ecu, text(bytes)); break; }
      }
    }
    const plans = [
      { ecu: METER, dids: METER_DIDS },
      ...[...this.names].filter(([ecu, name]) => BODY.test(name) && ecu !== METER).map(([ecu]) => ({ ecu, dids: BODY_DIDS, around: true })),
    ];
    for (const [ecu, did] of AGAIN) if (await ask(ecu, did)) found.set(`${ecu} ${did}`, { ecu, did });
    for (const [i, { ecu, dids, around }] of plans.entries()) {
      let silent = 0, read = 0;
      const look = async (list, title) => {
        for (const [k, did] of list.entries()) {
          if (silent >= SILENT) return;
          if (k % 32 === 0) progress(`2/2 項目を探しています… ${i + 1}/${plans.length}個目${title} ${Math.floor((k / list.length) * 100)}%（${found.size}件）`);
          const bytes = await ask(ecu, did);
          read++;
          silent = bytes === undefined ? silent + 1 : 0;
          if (bytes) found.set(`${ecu} ${did}`, { ecu, did });
        }
      };
      await look(dids, '');
      if (around) {
        // 返事のあった番号の上2桁は、残りも全部読む
        const pages = new Set([...found.values()].filter((f) => f.ecu === ecu).map((f) => f.did.slice(0, 2)));
        await look([...pages].flatMap((page) => run(0x20, 0xff).map((low) => page + low.slice(2))), 'の周り');
      }
      this.covered.push(`${ecu} ${read}個${silent >= SILENT ? '（返事が途切れて中断）' : ''}`);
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
    return `部品番号: ${[...this.names].map(([ecu, name]) => `${ecu}=${name}`).join(' ') || 'なし'}
調べた番号: ${this.covered.join('・') || 'なし'}（答えた項目 ${this.answered ?? this.found?.length ?? 0}件）
${super.report(full)}`;
  }
}
