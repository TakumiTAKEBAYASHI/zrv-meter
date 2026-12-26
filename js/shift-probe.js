// シフトレンジの読み取り方を探す。レンジを変えながらホンダ独自の項目（モード22＝読み取りのみ）を読み、変わった場所を見つける
// 候補は OBDb（github.com/OBDb）のシビックとZR-Vのデータから、レンジに関係しそうなものだけを選んだ
const MAIN = ['2321', '2331', '23E4', '2612', '2625', '2676', '2691', '3086'];
export const TARGETS = [
  ...['10', 'EF', '07', '01', '02', '06'].map((ecu) => ({ ecu, dids: MAIN })),
  { ecu: '60', dids: ['7020', '7021', '70C1'] },
  { ecu: '28', dids: ['4007'] },
  ...['1E', '1D', '0E'].map((ecu) => ({ ecu, dids: ['2321', '2331', '2221', '3086'] })),
];
export const ALLOWED_DIDS = new Set(TARGETS.flatMap((t) => t.dids));
export const RANGES = ['P', 'R', 'N', 'D', 'B', 'P（もう一度）'];
const REPEAT = 3; // 同じレンジで値が揺れる場所を除くため、続けて読む

export class ShiftProbe {
  // readDid(ecu, did) → バイト列 / null（この項目はない）/ undefined（返事がない）、stopped() → 停車中なら true
  constructor(readDid, stopped) {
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
      for (const [i, { ecu, dids }] of TARGETS.entries()) {
        progress(`項目を探しています… ${i + 1}/${TARGETS.length}`);
        await this.#check();
        for (const did of dids) {
          const bytes = await this.readDid(ecu, did);
          if (bytes === undefined) break; // このコンピューターは返事をしない
          if (bytes) { found.push({ ecu, did }); keep(ecu, did, bytes); }
        }
      }
      this.found = found;
    }
    for (let n = 0; n < REPEAT; n++) {
      progress(`読んでいます… ${n + 1}/${REPEAT}`);
      await this.#check();
      for (const { ecu, did } of this.found) {
        const bytes = await this.readDid(ecu, did);
        if (bytes) keep(ecu, did, bytes);
      }
    }
    await this.#check();
    this.samples.push({ range, values });
  }

  // レンジごとに値が決まっていて、レンジによって違う場所。見分けられるレンジが多い順
  changes() {
    const out = [];
    for (const { ecu, did } of this.found ?? []) {
      const key = `${ecu} ${did}`;
      const seen = this.samples.map((s) => ({ range: s.range, list: s.values.get(key) ?? [] })).filter((s) => s.list.length);
      const length = Math.min(...seen.flatMap((s) => s.list.map((b) => b.length)));
      if (seen.length < 2) continue;
      for (let at = 0; at < length; at++) {
        if (seen.some((s) => s.list.some((b) => b[at] !== s.list[0][at]))) continue;
        const values = seen.map((s) => ({ range: s.range, value: s.list[0][at] }));
        const kinds = new Set(values.map((v) => v.value)).size;
        const again = values.find((v) => v.range === RANGES.at(-1));
        const first = values.find((v) => v.range === 'P');
        if (kinds < 2 || (again && first && again.value !== first.value)) continue; // Pに戻して同じ値にならなければ、レンジではない
        out.push({ ecu, did, at, kinds, values });
      }
    }
    return out.sort((a, b) => b.kinds - a.kinds);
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
      ...shown.map((c) => `${c.ecu}-${c.did} [${c.at}] ${c.values.map((v) => `${short(v.range)}=${hex(v.value)}`).join(' ')}`),
    ];
    if (full) for (const s of this.samples) for (const [key, list] of s.values) lines.push(`${short(s.range)} ${key}: ${list.at(-1).map(hex).join('')}`);
    return lines.join('\n');
  }
}
