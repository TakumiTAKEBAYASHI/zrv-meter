// 広げた地図の上で、話して目的地を探す。走行中にも使うので、文字は打たせず、候補は大きく3つまでにして、結果は声でも伝える
import { addBranches, distanceText, find, toward } from './places.js';

const MAX = 3, KEEP_MS = 20000, ERROR_MS = 6000; // 触らなければ閉じるまでの時間

// 話を聞いて探す。Destination と共用。step: 'mic'（許可待ち）→ 'listen' → 'think' → 'search'
// max: 出す候補の数
export async function listenAndFind(voice, here, stop, step, max = 8) {
  step('mic');
  const said = await voice.hear(stop, step);
  if (!said.heard) throw new Error('聞き取れませんでした。もう一度話してください。');
  if (!(said.words || said.kind || said.place)) throw new Error(`「${said.heard}」から、探す場所が分かりませんでした。`);
  step('search', said);
  const { places, around } = await find(said, here());
  return { said, around, places: await addBranches(places.slice(0, max)) };
}
export const askReason = (e) => (/^HTTP|fetch|timed? ?out/i.test(e.message) ? '検索できませんでした。通信状況を確認して、もう一度試してください。' : e.message);

const STEPS = { mic: 'マイクを準備しています…', listen: 'お話しください', think: '聞き取っています…', search: '探しています…' };
// 読み上げる文
export function spoken(places, here) {
  if (!places.length) return '見つかりませんでした。';
  const [p] = places, twin = places.some((o) => o !== p && o.name === p.name) && p.area; // 同じ名前があるときは、町名も伝える
  const far = here ? distanceText(toward(here, p).m).replace('km', 'キロ').replace('m', 'メートル') : '';
  return `${places.length > 1 ? `${places.length}件あります。1件目は、` : ''}${p.name}${twin ? `、${twin}` : ''}${far && `、${far}先`}です。`;
}

export class MapAsk {
  // voice: { ready, hear }、here: () => 現在地、choose: (場所) => {}、preview: (候補, 選んだとき) => 地図で示す（空なら消す）、setup: () => キーがないとき、say: (文) => 読み上げ
  constructor(button, card, { voice, here, choose, preview, setup, say }) {
    Object.assign(this, { button, card, voice, here, choose, preview, setup, say, turn: 0 });
    this.text = card.querySelector('p');
    this.list = card.querySelector('ol');
    button.onclick = (e) => { e.stopPropagation(); this.#start(); };
    card.onclick = (e) => e.stopPropagation();
    card.querySelector('.ask-close').onclick = () => this.close();
    this.again = card.querySelector('.ask-mic');
    this.again.onclick = () => { if (this.ear) this.ear.abort(); else this.#start(); }; // 録音中は、話し終わりの合図
  }

  close() {
    if (this.card.hidden) return;
    this.turn++;
    this.ear?.abort();
    this.ear = null;
    clearTimeout(this.timer);
    this.card.hidden = true;
    this.button.hidden = false;
    this.preview([]);
  }

  #show(text, state, places = []) {
    this.text.textContent = text;
    this.card.dataset.state = state;
    const here = this.here();
    this.list.replaceChildren(...places.map((p, i) => {
      const item = document.createElement('li'), pick = document.createElement('button'), mark = document.createElement('em'), name = document.createElement('b'), area = document.createElement('small'), far = document.createElement('i');
      mark.textContent = i + 1;
      name.textContent = p.name;
      far.textContent = here ? distanceText(toward(here, p).m) : '';
      area.append(far, p.area || p.detail || '');
      name.append(area);
      pick.append(mark, name);
      pick.onclick = () => this.#pick(p);
      item.append(pick);
      return item;
    }));
    this.preview(places, (p) => this.#pick(p));
  }

  #pick(p) { this.close(); this.choose({ name: p.name, detail: p.detail, lat: p.lat, lon: p.lon }); }

  #leave(ms) { clearTimeout(this.timer); this.timer = setTimeout(() => this.close(), ms); }

  async #start() {
    if (!this.voice.ready()) { this.setup(); return; }
    const turn = ++this.turn, ear = this.ear = new AbortController();
    clearTimeout(this.timer);
    this.card.hidden = false;
    this.button.hidden = true;
    try {
      const { said, places, around } = await listenAndFind(this.voice, this.here, ear.signal, (step, r) => {
        if (turn !== this.turn) return;
        if (step === 'think') this.ear = null;
        this.#show(r ? `「${r.heard}」` : STEPS[step], step);
      }, MAX);
      if (turn !== this.turn) return;
      const top = places;
      this.#show(`「${said.heard}」${around && !said.heard.includes(around) ? `（${around}の周り）` : ''}${top.length ? '' : 'は見つかりませんでした'}`, top.length ? 'found' : 'error', top);
      this.say(spoken(top, this.here()));
      this.#leave(top.length ? KEEP_MS : ERROR_MS);
    } catch (e) {
      if (turn !== this.turn) return;
      this.ear = null;
      this.#show(askReason(e), 'error');
      this.#leave(ERROR_MS);
    }
  }

  // 知らせだけを出す
  tell(text) { this.turn++; this.card.hidden = false; this.button.hidden = true; this.#show(text, 'error'); this.#leave(ERROR_MS); }
}
