// 広げた地図の右側に、高速道路のこの先の施設を並べる。タップで全部の一覧にする
import { distanceText } from './places.js';
import { minutesText } from './route.js';

const ROWS = 4;
const KIND = { S: ['SA', 'rest'], P: ['PA', 'rest'], J: ['JCT', 'fork'], I: ['IC', ''], M: ['SIC', ''], E: ['出口', ''] };
const rest = (p) => /[SP]/.test(p.kinds);

// 近い順に ROWS 件。その中にSA・PAがなければ、最後の1件を次のSA・PAに替える
export function pick(list) {
  const first = list.slice(0, ROWS);
  if (first.some(rest)) return first;
  const next = list.slice(ROWS).find(rest);
  return next ? [...first.slice(0, -1), next] : first;
}

export function describe(p) {
  const main = [...'SPJIME'].find((k) => p.kinds.includes(k)), [label, tone] = KIND[main];
  const also = [...'JIM'].filter((k) => k !== main && p.kinds.includes(k)).map((k) => (k === 'M' ? 'スマートIC' : KIND[k][0])).join('・');
  return { label, tone, name: p.name, note: p.out ? 'ここで降りる' : also, out: !!p.out, far: distanceText(p.m), time: minutesText(p.s) };
}

export class RoadPanel {
  constructor(box) {
    this.box = box;
    this.open = false;
    this.shown = '';
    this.data = null;
    const toggle = (e) => { e.stopPropagation(); this.open = !this.open; box.setAttribute('aria-expanded', this.open); if (!this.open) box.querySelector('ol').scrollTop = 0; this.show(this.data); };
    box.onclick = toggle;
    box.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); } };
    // 一覧をなぞっても、地図の開け閉めや目的地の長押しにならないようにする
    box.addEventListener('pointerdown', (e) => { if (this.open) e.stopPropagation(); });
  }

  show(data) {
    this.data = data;
    this.box.hidden = !data;
    if (!data) { if (this.open) { this.open = false; this.box.setAttribute('aria-expanded', false); } return; }
    const rows = (this.open ? data.list : pick(data.list)).map(describe), key = JSON.stringify([data.name, this.open, rows]);
    if (key === this.shown) return;
    this.shown = key;
    const list = this.box.querySelector('ol'), same = JSON.stringify([data.name, this.open, rows.map(({ far, time, ...r }) => r)]);
    if (same === this.same) { // 並びが同じなら数字だけ書き換え、スクロールを止めない
      rows.forEach((r, i) => { const [far, time] = list.children[i].querySelector('i').childNodes; far.textContent = r.far; time.textContent = r.time; });
      return;
    }
    this.same = same;
    const el = (tag, text, cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
    const head = this.box.querySelector('p');
    head.children[0].textContent = data.name || '高速道路';
    head.children[1].textContent = this.open ? '閉じる' : 'すべて ›';
    const items = rows.map((r) => {
      const li = el('li', ''), name = el('span', ''), far = el('i', r.far);
      name.append(el('strong', r.name), ...(r.note ? [el('small', r.note, r.out ? 'out' : '')] : []));
      far.append(el('small', r.time));
      li.append(el('em', r.label, r.tone), name, far);
      return li;
    });
    list.replaceChildren(...items);
  }
}
