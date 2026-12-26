// ランプ（ブレーキ・ウインカー・ライト）の読み取り方を探す。操作を変えながらホンダ独自の項目（モード22＝読み取りのみ）を読み、変わった場所を見つける。
// ウインカーは公開データに載っていないので、実車で返事のあった メーター（60）と 53 は、近い番号も続けて調べる
import { ShiftProbe } from './shift-probe.js';

const run = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => (from + i).toString(16).toUpperCase().padStart(4, '0'));
const LAMP_TARGETS = [
  { ecu: '28', dids: ['4004', '4005', '4000', '4001', '4002', '4003', '4006', '4007'] },
  { ecu: '60', dids: ['7010', '7012', ...run(0x7000, 0x70cf).filter((d) => d !== '7010' && d !== '7012')] },
  { ecu: '53', dids: ['8000', '8001', ...run(0x8002, 0x801f), ...run(0x0001, 0x000f)] },
];
export const LAMP_DIDS = new Set(LAMP_TARGETS.flatMap((t) => t.dids));
export const LAMP_STEPS = [
  { id: 'off', name: '消灯', ask: 'ブレーキから足を離し、ウインカーとライトを消して' },
  { id: 'brake', name: 'ブレーキ', ask: 'ブレーキを踏んだまま' },
  { id: 'left', name: '左', ask: 'ブレーキから足を離し、左ウインカーを出して' },
  { id: 'right', name: '右', ask: '右ウインカーを出して' },
  { id: 'light', name: 'ライト', ask: 'ウインカーを消し、ヘッドライトをつけて' },
  { id: 'off2', name: '消灯2', ask: 'ライトを消して、最初と同じ状態に戻して' },
];
const REPEAT = 5; // 点滅は、続けて読んだ値が変わることで見分ける
const BLINKS = new Set(['left', 'right', 'hazard']);
const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');

export class LampProbe extends ShiftProbe {
  constructor(readDid, stopped) {
    super(readDid, stopped, { targets: LAMP_TARGETS, repeat: REPEAT });
    this.steps = LAMP_STEPS;
  }

  // 消灯のときは決まった値で、操作したときだけ変わるビット。同じ変わり方のビットは、バイトごとにまとめる
  changes() {
    const out = [];
    for (const { ecu, did } of this.found ?? []) {
      const seen = this.samples.map((s) => ({ step: s.range, list: s.values.get(`${ecu} ${did}`) ?? [] })).filter((s) => s.list.length);
      const rest = seen.filter((s) => s.step.startsWith('off')).flatMap((s) => s.list);
      const acts = seen.filter((s) => !s.step.startsWith('off'));
      if (!rest.length || !acts.length) continue;
      const length = Math.min(...seen.flatMap((s) => s.list.map((b) => b.length)));
      for (let at = 0; at < length; at++) {
        const groups = new Map();
        for (let bit = 0x80; bit; bit >>= 1) {
          const base = rest[0][at] & bit;
          if (rest.some((b) => (b[at] & bit) !== base)) continue;
          const how = acts.map(({ step, list }) => {
            const n = list.filter((b) => (b[at] & bit) !== base).length;
            return n === 0 ? null : { step, blink: n < list.length };
          }).filter(Boolean);
          if (!how.length) continue;
          const key = JSON.stringify(how);
          groups.set(key, { ecu, did, at, mask: (groups.get(key)?.mask ?? 0) | bit, how });
        }
        out.push(...groups.values());
      }
    }
    // 1つの操作だけで変わり、変わり方もその操作らしい（ウインカー以外は点滅しない）ものを先に
    const doubt = ({ how }) => (how.length - 1) * 2 + how.filter((h) => h.blink && !BLINKS.has(h.step)).length;
    return out.sort((a, b) => doubt(a) - doubt(b));
  }

  report(full = false) {
    const name = (id) => this.steps.find((s) => s.id === id).name;
    const all = this.changes();
    const shown = full ? all : all.slice(0, 14);
    const lines = [
      `読んだ操作: ${this.samples.map((s) => name(s.range)).join(' ')}`,
      `応答した項目: ${(this.found ?? []).map((f) => `${f.ecu}-${f.did}`).join(' ') || 'なし'}`,
      `操作で変わった場所: ${all.length}か所${all.length > shown.length ? `（上位${shown.length}）` : ''}　~は読むたびに変化`,
      ...shown.map((c) => `${c.ecu}-${c.did} [${c.at}]&${hex(c.mask)} ${c.how.map((h) => name(h.step) + (h.blink ? '~' : '')).join(' ')}`),
    ];
    // 点滅を後から確かめられるよう、読むたびに違った値はすべて残す
    if (full) for (const s of this.samples) for (const [key, list] of s.values) for (const v of new Set(list.map((b) => b.map(hex).join('')))) lines.push(`${name(s.range)} ${key}: ${v}`);
    return lines.join('\n');
  }
}
