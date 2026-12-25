// OpenStreetMapの地図に、走った道と現在位置を描く。見えている範囲の画像だけを読み込む
const SIZE = 256, MIN = 3, MAX = 18;
export const project = (lat, lon, zoom) => {
  const n = SIZE * 2 ** zoom, s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
};
// すべての点が w×h に入る、いちばん大きい縮尺と中心
export function fit(points, w, h) {
  const at = points.map((p) => project(p[2], p[3], 0));
  const [x0, x1] = [Math.min(...at.map((p) => p[0])), Math.max(...at.map((p) => p[0]))];
  const [y0, y1] = [Math.min(...at.map((p) => p[1])), Math.max(...at.map((p) => p[1]))];
  const zoom = Math.floor(Math.log2(Math.min((w * 0.84) / (x1 - x0 || 1e-9), (h * 0.8) / (y1 - y0 || 1e-9))));
  return { zoom: Math.max(MIN, Math.min(17, zoom)), x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

export class MapView {
  constructor(box) {
    this.box = box;
    box.innerHTML = '<div class="tiles-layer"></div><svg class="route"><g><path class="whole"/><path class="past"/></g><path class="here" d="M0,-13L9,10L0,5L-9,10Z"/></svg>';
    this.layer = box.querySelector('.tiles-layer');
    this.group = box.querySelector('g');
    this.whole = box.querySelector('.whole');
    this.past = box.querySelector('.past');
    this.here = box.querySelector('.here');
    this.tiles = new Map();
    this.zoom = 16;
    this.all = false;
  }

  open(playback) {
    this.play = playback;
    this.#redraw();
  }

  zoomBy(n) {
    if (this.all) { this.zoom = Math.max(this.zoom, 14); this.all = false; } else this.zoom = Math.max(MIN, Math.min(MAX, this.zoom + n));
    this.#redraw();
  }

  // 線の元になる位置が変わった
  refresh() { this.fitFor = null; this.#redraw(); }

  showAll(on) {
    this.all = on;
    this.#redraw();
  }

  #redraw() { this.drawnZoom = null; }

  #path(lines, zoom) {
    return lines.map((l) => `M${l.map((p) => { const [x, y] = project(p[2], p[3], zoom); return `${(x - this.origin[0]).toFixed(1)},${(y - this.origin[1]).toFixed(1)}`; }).join('L')}`).join('');
  }

  draw(t) {
    const at = this.play?.place(t);
    const w = this.box.clientWidth, h = this.box.clientHeight;
    if (!at || !w || !h) return;
    let zoom = this.zoom, center;
    if (this.all) {
      const key = `${w}x${h}`;
      if (this.fitKey !== key || this.fitFor !== this.play) { this.fitKey = key; this.fitFor = this.play; this.fitted = fit(this.play.places, w, h); }
      zoom = this.fitted.zoom;
      center = [this.fitted.x * 2 ** zoom, this.fitted.y * 2 ** zoom];
    }
    const [x, y] = project(at.lat, at.lon, zoom);
    center ??= [x, y];
    const left = center[0] - w / 2, top = center[1] - h / 2;
    if (this.drawnZoom !== zoom) {
      this.drawnZoom = zoom;
      this.origin = project(this.play.places[0][2], this.play.places[0][3], zoom);
      this.whole.setAttribute('d', this.#path(this.play.lines(), zoom));
      this.pastIndex = -1;
      this.layer.replaceChildren();
      this.tiles.clear();
    }
    if (this.pastIndex !== at.index) {
      this.pastIndex = at.index;
      this.past.setAttribute('d', this.#path(this.play.lines(at.index + 1), zoom));
    }
    this.group.setAttribute('transform', `translate(${this.origin[0] - left} ${this.origin[1] - top})`);
    this.here.setAttribute('transform', `translate(${x - left} ${y - top}) rotate(${at.heading ?? 0})`);
    this.here.classList.toggle('lost', at.lost);
    this.#load(left, top, w, h, zoom);
  }

  #load(left, top, w, h, zoom) {
    const n = 2 ** zoom;
    const need = new Set();
    for (let ty = Math.max(0, Math.floor(top / SIZE)); ty <= Math.min(n - 1, Math.floor((top + h) / SIZE)); ty++) {
      for (let tx = Math.floor(left / SIZE); tx <= Math.floor((left + w) / SIZE); tx++) {
        const key = `${tx}/${ty}`;
        need.add(key);
        let img = this.tiles.get(key);
        if (!img) {
          img = new Image(SIZE, SIZE);
          img.alt = '';
          img.onload = () => img.classList.add('ready');
          img.src = `https://tile.openstreetmap.org/${zoom}/${((tx % n) + n) % n}/${ty}.png`;
          this.tiles.set(key, img);
          this.layer.append(img);
        }
        img.style.transform = `translate(${Math.round(tx * SIZE - left)}px,${Math.round(ty * SIZE - top)}px)`;
      }
    }
    for (const [key, img] of this.tiles) if (!need.has(key)) { img.remove(); this.tiles.delete(key); }
  }
}
