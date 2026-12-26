// 目的地を選ぶ画面と、選んだ目的地の保存（この端末のブラウザ内だけ）
import { distanceText, search, toward } from './places.js';

const STORE = 'zrv-dest', RECENT = 'zrv-dest-recent';
const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 今回だけ使う */ } };

// here: () => 現在地か null、locked: () => 走行中か、changed: (目的地か null) => {}
export class Destination {
  constructor(panel, { here, locked, changed }) {
    Object.assign(this, { panel, here, locked, changed });
    const $ = (s) => panel.querySelector(s);
    this.input = $('input');
    this.list = $('ul');
    this.text = $('.dest-text');
    this.clear = $('.dest-clear');
    this.at = read(STORE);
    this.turn = 0;
    $('.dest-form').onsubmit = (e) => { e.preventDefault(); this.input.blur(); this.#search(); };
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

  close() { this.turn++; this.panel.hidden = true; }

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
    const turn = ++this.turn;
    this.#show([], '検索しています…');
    try {
      const found = await search(q, this.here());
      if (turn === this.turn) this.#show(found, found.length ? `「${q}」の検索結果` : '見つかりませんでした。別の言葉か、住所で試してください。');
    } catch { if (turn === this.turn) this.#show([], '検索できませんでした。通信状況を確認して、もう一度試してください。'); }
  }
}
