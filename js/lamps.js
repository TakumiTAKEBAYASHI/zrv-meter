// OBD2端子に流れている車内通信を「聞くだけ」で調べ、ランプ類の信号を探す。
// 車には何も送らない（ELM327の無送信モニター）。

// 近い世代のホンダ車の公開解析データ（commaai/opendbc）で知られている信号。[ID, バイト, ビット]
const KNOWN = {
  '17C:4:0': 'ブレーキスイッチ', '17C:6:5': 'ブレーキ操作', '374:6:6': 'ヘッドライト', '374:5:6': 'オートライト',
  '326:3:3': '右ウインカー', '326:3:2': '左ウインカー',
};
const CANDIDATES = ['17C', '326', '374', '37B', '1BE'];

export const STEPS = [
  { id: 'base', name: '基準', ask: 'Pレンジで、ブレーキを離し、ライトとウインカーを消してください。ライトはAUTOではなくOFFにします（OFFにできない車はそのままで構いません）' },
  { id: 'brake', name: 'ブレーキ', ask: 'ブレーキを踏んだままにしてください' },
  { id: 'head', name: 'ヘッドライト', ask: 'ブレーキを離し、ヘッドライトをつけてください' },
  { id: 'high', name: 'ハイビーム', ask: 'ハイビームにしてください（前に人や車がいないときだけ）' },
  { id: 'left', name: '左ウインカー', ask: 'ライトを最初の状態に戻し、左ウインカーを出してください' },
  { id: 'right', name: '右ウインカー', ask: '右ウインカーを出してください' },
  { id: 'after', name: '元の状態', ask: 'ウインカーを消し、最初の状態に戻してください' },
];

// 受信した文字列 → Map(ID → [バイト列])。途中で切れた行は除く
export function parseFrames(text, idLength) {
  const line = new RegExp(`^([0-9A-F]{${idLength}})((?:[0-9A-F]{2}){1,8})$`);
  const all = new Map();
  for (const raw of text.split(/[\r\n]+/)) {
    const m = raw.replace(/\s/g, '').match(line);
    if (!m) continue;
    if (!all.has(m[1])) all.set(m[1], []);
    all.get(m[1]).push(m[2].match(/../g).map((h) => parseInt(h, 16)));
  }
  for (const [id, list] of all) {
    const len = Math.max(...list.map((b) => b.length));
    all.set(id, list.filter((b) => b.length === len));
  }
  return all;
}

// 通信データ以外の応答（STOPPED、? など）を、種類ごとに数える
export function otherReplies(text, idLength) {
  const count = new Map();
  for (const raw of text.split(/[\r\n]+/)) {
    const line = raw.trim();
    if (!line || parseFrames(line, idLength).size) continue;
    // 途中で切れたデータの中身は残さない
    const key = /^[0-9A-F ]{5,}$/.test(line) ? '途中で切れたデータ' : line.slice(0, 24);
    count.set(key, (count.get(key) ?? 0) + 1);
  }
  return [...count].slice(0, 8).map(([k, n]) => `${k}×${n}`).join(' ') || '応答なし';
}

export function merge(...maps) {
  const out = new Map();
  for (const m of maps) for (const [id, list] of m) out.set(id, [...(out.get(id) ?? []), ...list]);
  return out;
}

// 基準ではずっと同じ値で、操作中だけ変わったビットを探す
export function findChanges(records) {
  const base = merge(records.base ?? new Map(), records.after ?? new Map());
  const found = [];
  for (const step of STEPS) {
    if (step.id === 'base' || step.id === 'after' || !records[step.id]) continue;
    for (const [id, list] of records[step.id]) {
      const rest = base.get(id);
      if (!rest || rest.length < 3 || rest[0].length !== list[0].length) continue;
      for (let byte = 0; byte < rest[0].length; byte++) for (let bit = 0; bit < 8; bit++) {
        const at = (b) => (b[byte] >> bit) & 1;
        const v = at(rest[0]);
        if (rest.some((b) => at(b) !== v)) continue;
        const changed = list.filter((b) => at(b) !== v).length;
        if (changed) found.push({ step: step.id, id, byte, bit, on: 1 - v, ratio: changed / list.length });
      }
    }
  }
  const key = (f) => `${f.id}:${f.byte}:${f.bit}`;
  const steps = new Map();
  for (const f of found) steps.set(key(f), [...(steps.get(key(f)) ?? []), f.step]);
  // ハイビーム中はヘッドライトもついたままなので、両方で変わる信号はヘッドライトとみなす
  const only = (f) => steps.get(key(f)).every((s) => s === f.step || (f.step === 'head' && s === 'high'));
  return found
    .map((f) => ({ ...f, only: only(f), known: KNOWN[key(f)] ?? '' }))
    .sort((a, b) => !!b.known - !!a.known || b.only - a.only || b.ratio - a.ratio);
}

export class LampProbe {
  constructor(elm) { this.elm = elm; }

  // 端子に信号が流れているかを確かめる。流れていれば true
  async open() {
    // ユニットが命令に対応しているかを、あとで確かめられるように応答を残す
    this.notes = [];
    const setup = async (cmd) => { this.notes.push(`${cmd}: ${String(await this.elm.command(cmd)).trim().replace(/\s+/g, ' ').slice(0, 24) || '応答なし'}`); };
    await setup('ATCAF0');
    await setup('ATCSM1'); // 受信の確認応答も返さない
    this.seen = {};
    for (const [proto, len] of [['7', 8], ['6', 3]]) {
      await setup(`ATSP${proto}`);
      await this.#all();
      const text = await this.elm.monitor(2500);
      this.seen[len] = parseFrames(text, len);
      this.notes.push(`ATMA(${len === 3 ? 11 : 29}bit): ${otherReplies(text, len)}`);
    }
    return this.seen[3].size > 0 || this.seen[8].size > 0;
  }

  async #all() {
    await this.elm.command('ATCM000');
    await this.elm.command('ATCF000');
  }

  // 1つの操作について約6秒間記録する（以後は11bitの通信だけを対象にする）
  async record() {
    await this.#all();
    const parts = [parseFrames(await this.elm.monitor(3000), 3)];
    for (const id of CANDIDATES) {
      await this.elm.command(`ATCRA${id}`);
      parts.push(parseFrames(await this.elm.monitor(500), 3));
    }
    return merge(...parts);
  }
}

// 結果の文章。車台番号などが混ざらないよう、変化した信号の位置だけを書き出す
export function report(seen, changes, notes = []) {
  const ids = (m) => [...m].map(([id, l]) => `${id}(${l.length})`).join(' ') || 'なし';
  const lines = ['--- ランプ信号の調査 ---', `11bit: ${ids(seen[3])}`, `29bit: ${ids(seen[8])}`, `ユニットの応答: ${notes.join(' / ')}`];
  for (const s of STEPS) {
    const list = changes.filter((c) => c.step === s.id).slice(0, 25);
    if (s.id === 'base' || s.id === 'after') continue;
    lines.push(`${s.name}: ${list.map((c) => `${c.id}[${c.byte}.${c.bit}]→${c.on} ${Math.round(c.ratio * 100)}%${c.only ? ' 固有' : ''}${c.known ? ` ${c.known}?` : ''}`).join(', ') || '変化なし'}`);
  }
  return lines.join('\n');
}
