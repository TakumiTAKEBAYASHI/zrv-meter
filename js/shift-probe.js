// シフトレンジの読み取り方を探す。レンジを変えながらホンダ独自の項目（モード22＝読み取りのみ）を読み、変わった場所を見つける
// 候補は OBDb（github.com/OBDb）にあるホンダ車のデータから選んだ。
// EF はハイブリッド系をまとめて呼ぶ宛先（DBEF）。2023年式のZR-Vが 2001・2010・2012 に答えた記録がある
const list = (text) => text.trim().split(/\s+/);
export const TARGETS = [
  { ecu: 'EF', dids: list('2001 2010 2012 2222') },
  ...['01', '02', '06', '07'].map((ecu) => ({ ecu, dids: list('2001 2010 2012 202A 2201 2221 2301 2660') })),
  { ecu: '10', dids: list(`2612 2691 2200 2341 2342 23E0 23E1 23E2 23E3 23E4 2511 2512 2514 2516 2580 2600 2601 260F 2610 2611 2614 2615 2616 2617 261A
    2620 2621 2622 2623 2624 2625 2627 262A 2630 2660 2661 2662 2664 2665 2667 2668 2669 266A 266B 266E 266F 2670 2671 2672 2673 2674 2676 2677 2678 2679
    267A 267B 267C 267D 267E 267F 2680 2681 2682 2683 2684 2685 2686 2688 2689 268A 268B 268C 268D 268E 268F 2690 2692 2693 2694 2695 2697 2698 2699
    269A 269B 269C 269D 3000 3001 300C 3014`) },
  { ecu: '28', dids: list('4007 4000 4001 4002 4003 4004 4005 4006 4008 4030 4031 4032 4033 4034 4035 4036 4037 4038 4039 4070 4071 4072 4073') },
  { ecu: '60', dids: list('7020 7021 70C1 7010 7012 7022 702B 7061 7068 7090 70A0 70A1 70A4 70A8 70A9 70C0 70C2 70C3') },
  { ecu: '2A', dids: list('4201') },
  { ecu: '30', dids: list('3004 3008') },
  { ecu: '53', dids: list('8000 8001 8003 8005 8010') },
];
export const ALLOWED_DIDS = new Set(TARGETS.flatMap((t) => t.dids));
export const RANGES = ['P', 'R', 'N', 'D', 'P（もう一度）'];
const REPEAT = 3; // 同じレンジで値が揺れる場所を除くため、続けて読む

export class ShiftProbe {
  // readDid(ecu, did) → バイト列 / null（この項目はない）/ undefined（返事がない）、stopped() → 停車中なら true
  constructor(readDid, stopped, { targets = TARGETS, repeat = REPEAT } = {}) {
    this.targets = targets;
    this.repeat = repeat;
    this.readDid = readDid;
    this.stopped = stopped;
    this.found = null; // 応答した項目 [{ ecu, did }]
    this.samples = []; // [{ range, values: Map('10 2321' → [バイト列…]) }]
  }

  async #check() {
    if (!await this.stopped()) throw new Error('停車中か確認できないため、中止しました');
  }

  async read(range, progress = () => {}) {
    const values = new Map();
    const keep = (ecu, did, bytes) => {
      const key = `${ecu} ${did}`;
      values.set(key, [...(values.get(key) ?? []), bytes]);
    };
    await this.#check();
    if (!this.found) {
      const found = [];
      const total = this.targets.reduce((sum, t) => sum + t.dids.length, 0);
      let done = 0;
      for (const { ecu, dids } of this.targets) {
        await this.#check();
        let silent = 0;
        for (const [n, did] of dids.entries()) {
          if (n % 8 === 0) progress(`項目を探しています… ${Math.floor(((done + n) / total) * 100)}%`);
          if (n && n % 8 === 0) await this.#check();
          const bytes = await this.readDid(ecu, did);
          silent = bytes === undefined ? silent + 1 : -Infinity;
          if (silent === 2) break; // このコンピューターは返事をしない
          if (bytes) { found.push({ ecu, did }); keep(ecu, did, bytes); }
        }
        done += dids.length;
      }
      this.found = found;
    }
    for (let n = 0; n < this.repeat; n++) {
      progress(`読んでいます… ${n + 1}/${this.repeat}`);
      await this.#check();
      for (const { ecu, did } of this.found) {
        const bytes = await this.readDid(ecu, did);
        if (bytes) keep(ecu, did, bytes);
      }
    }
    await this.#check();
    this.samples.push({ range, values });
  }

  // レンジごとに値が決まっていて、レンジによって違う場所。見分けられるレンジが多い順。
  // 同じバイトに揺れるビットが混ざっていても見つかるよう、揺れないビット（mask）だけで比べる
  changes() {
    const out = [];
    for (const { ecu, did } of this.found ?? []) {
      const key = `${ecu} ${did}`;
      const seen = this.samples.map((s) => ({ range: s.range, list: s.values.get(key) ?? [] })).filter((s) => s.list.length);
      const length = Math.min(...seen.flatMap((s) => s.list.map((b) => b.length)));
      if (seen.length < 2) continue;
      for (let at = 0; at < length; at++) {
        const of = (range) => seen.find((s) => s.range === range)?.list[0][at];
        const first = of('P'), again = of(RANGES.at(-1));
        let mask = first == null || again == null ? 0xff : 0xff & ~(first ^ again); // Pに戻して同じ値にならなければ、レンジではない
        for (const s of seen) for (const b of s.list) mask &= ~(b[at] ^ s.list[0][at]);
        const values = seen.map((s) => ({ range: s.range, value: s.list[0][at] & mask }));
        const kinds = new Set(values.map((v) => v.value)).size;
        if (kinds > 1) out.push({ ecu, did, at, mask, kinds, values });
      }
    }
    return out.sort((a, b) => b.kinds - a.kinds || b.mask - a.mask);
  }

  // full: 読んだ値をすべて付ける（ファイル保存用）
  report(full = false) {
    const hex = (n) => n.toString(16).toUpperCase().padStart(2, '0');
    const short = (r) => (r === RANGES.at(-1) ? 'P2' : r);
    const all = this.changes();
    const shown = full ? all : all.slice(0, 14);
    const lines = [
      `読んだレンジ: ${this.samples.map((s) => short(s.range)).join(' ')}`,
      `応答した項目: ${(this.found ?? []).map((f) => `${f.ecu}-${f.did}`).join(' ') || 'なし'}`,
      `レンジで変わった場所: ${all.length}か所${all.length > shown.length ? `（上位${shown.length}）` : ''}`,
      ...shown.map((c) => `${c.ecu}-${c.did} [${c.at}]${c.mask === 0xff ? '' : `&${hex(c.mask)}`} ${c.values.map((v) => `${short(v.range)}=${hex(v.value)}`).join(' ')}`),
    ];
    if (full) for (const s of this.samples) for (const [key, list] of s.values) lines.push(`${short(s.range)} ${key}: ${list.at(-1).map(hex).join('')}`);
    return lines.join('\n');
  }
}
