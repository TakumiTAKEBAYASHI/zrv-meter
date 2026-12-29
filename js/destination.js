// 目的地を選ぶ画面と、選んだ目的地の保存（この端末のブラウザ内だけ）
import { KINDS, distanceText, find, search, toward } from './places.js';

const STORE = 'zrv-dest', RECENT = 'zrv-dest-recent';
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 今回だけ使う */ } };

// here: () => 現在地か null、locked: () => 走行中か、changed: (目的地か null) => {}、voice: 音声検索 { ready, hear }
export class Destination {
  constructor(panel, { here, locked, changed, voice }) {
    Object.assign(this, { panel, here, locked, changed, voice });
    const $ = (s) => panel.querySelector(s);
    this.input = $('input');
    this.list = $('ul');
    this.text = $('.dest-text');
    this.clear = $('.dest-clear');
    this.at = read(STORE);
    this.turn = 0;
    $('.dest-form').onsubmit = (e) => { e.preventDefault(); this.input.blur(); this.#search(); };
    this.mic = $('.dest-mic');
    this.mic.onclick = () => this.#listen();
    $('.dest-close').onclick = () => this.close();
    this.clear.onclick = () => { this.set(null); this.close(); };
  }

  set(place) {
    this.at = place;
    write(STORE, place);
    if (place) write(RECENT, [place, ...(read(RECENT) ?? []).filter((p) => toward(p, place).m > 30)].slice(0, 6));
    this.changed(place);
  }

  // picked: 地図の長押しで選んだ場所
  open(picked) {
    if (this.locked()) return false;
    this.turn++;
    this.panel.hidden = false;
    this.input.value = '';
    this.clear.hidden = !this.at;
    const recent = read(RECENT) ?? [];
    this.#show(picked ? [picked] : recent, picked ? 'ここを目的地にしますか？' : this.at ? `今の目的地: ${this.at.name}` : recent.length ? '最近の目的地' : '施設名か住所を入れてください。地図の長押しでも選べます。');
    return true;
  }

  close() { this.turn++; this.#quiet(); this.panel.hidden = true; }

  // 録音を終える
  #quiet() { this.ear?.abort(); this.ear = null; this.mic.setAttribute('aria-pressed', false); }

  // 走り出したら閉じる
  check() { if (!this.panel.hidden && this.locked()) this.close(); }

  #show(places, text) {
    const here = this.here();
    this.text.textContent = text;
    this.list.replaceChildren(...places.map((p) => {
      const item = document.createElement('li'), button = document.createElement('button');
      const name = document.createElement('strong'), detail = document.createElement('span');
      name.textContent = p.name;
      detail.textContent = [here && distanceText(toward(here, p).m), p.detail].filter(Boolean).join('・');
      button.append(name, detail);
      button.onclick = () => { if (!this.locked()) this.set({ name: p.name, detail: p.detail, lat: p.lat, lon: p.lon }); this.close(); };
      item.append(button);
      return item;
    }));
  }

  async #search() {
    const q = this.input.value.trim();
    if (!q) return;
    this.#quiet();
    const turn = ++this.turn;
    this.#show([], '検索しています…');
    try {
      const found = await search(q, this.here());
      if (turn === this.turn) this.#show(found, found.length ? `「${q}」の検索結果` : '見つかりませんでした。別の言葉か、住所で試してください。');
    } catch { if (turn === this.turn) this.#show([], '検索できませんでした。通信状況を確認して、もう一度試してください。'); }
  }

  async #listen() {
    if (this.ear) { this.#quiet(); return; } // 話し終わりのボタンとしても使う
    if (!this.voice.ready()) {
      this.#show([], '話して探すには、Gemini のキーが必要です。下の「音声検索の設定」に入れてください。');
      const box = this.panel.querySelector('.dest-gemini');
      box.open = true;
      box.scrollIntoView({ block: 'start' });
      return;
    }
    const turn = ++this.turn, ear = this.ear = new AbortController();
    const say = (text) => { if (turn === this.turn) this.#show([], text); };
    this.input.blur();
    this.mic.setAttribute('aria-pressed', true);
    say('マイクの許可を聞かれたら「許可」を押してください。');
    try {
      const said = await this.voice.hear(ear.signal, (step) => {
        if (step === 'think' && this.ear === ear) this.#quiet();
        say(step === 'listen' ? 'お話しください（例: 近くのガソリンスタンド）' : '聞き取っています…');
      });
      if (turn !== this.turn) return;
      if (!said.heard || !(said.words || said.kind || said.place)) return say(said.heard ? `「${said.heard}」から、探す場所が分かりませんでした。` : '聞き取れませんでした。もう一度話してください。');
      this.input.value = said.words || said.place || KINDS[said.kind][0];
      say(`「${said.heard}」を検索しています…`);
      const { places, around } = await find(said, this.here());
      if (turn === this.turn) this.#show(places, `「${said.heard}」${around ? `（${around}の周り）` : ''}${places.length ? 'の検索結果' : 'は見つかりませんでした。別の言い方で試してください。'}`);
    } catch (e) { say(/^HTTP|fetch|timed? ?out/i.test(e.message) ? '検索できませんでした。通信状況を確認して、もう一度試してください。' : e.message); }
    if (this.ear === ear) this.#quiet();
  }
}
