// 走行中の地図。表示している間だけ、周辺の地図データを OpenFreeMap から読み込む（場所が配信元に伝わる）
import { zoomFor } from './follow.js';
import { CREDIT, mapStyle } from './map-style.js';
import { distanceText, toward } from './places.js';
import { isNear, turnDistance, turnPath } from './turns.js';

const HOST = 'https://tiles.openfreemap.org';
const FRAME_MS = 66; // 描き直しの間隔。メーターとBluetoothの処理を優先する
const RETRY_MS = 10000;
// 広げた地図の上端を、赤い線の形に沿って背景へ溶け込ませる。線の形を少しずつ下げて薄く重ねる（座標はメーターと同じ縮尺で、上端が0）
function fade(depth = 90, steps = 36) {
  const clear = (i) => { const t = i / steps; return t * t * (3 - 2 * t); }; // i 枚目より下に残る地図の明るさ
  const layers = Array.from({ length: steps }, (_, i) => {
    const y = (v) => (1 + v + (depth * (i + 1)) / steps).toFixed(1);
    const keep = clear(i) / clear(i + 1);
    return `<path fill-opacity="${(1 - keep).toFixed(4)}" d="M-1500,-20V${y(0)}H350Q368,${y(0)} 382,${y(2.4)}L440,${y(13.2)}Q456,${y(16.4)} 478,${y(16.4)}H522Q544,${y(16.4)} 560,${y(13.2)}L618,${y(2.4)}Q632,${y(0)} 650,${y(0)}H2500V-20Z"/>`;
  });
  return `<svg class="live-map-fade" viewBox="0 0 1000 120" preserveAspectRatio="xMidYMin meet" aria-hidden="true">${layers.join('')}</svg>`;
}
const LIB = new URL('../vendor/maplibre/', import.meta.url);
const NORTH = 'zrv-map-north';
const wrap = (d) => ((d + 540) % 360) - 180;

const line = (points) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: points ?? [] } });

let library = null;
function load() {
  library ??= import(`${LIB}maplibre-gl.js`).then((lib) => { lib.setWorkerUrl(`${LIB}maplibre-gl-worker.js`); lib.setWorkerCount(1); return lib; })
    .catch((e) => { library = null; throw e; });
  return library;
}

export class LiveMap {
  // hold: (場所) => {}。地図を長押しした
  constructor(box, hold) {
    this.box = box;
    box.innerHTML = `<div class="live-map-canvas"></div>${fade()}
      <svg class="live-map-pin" viewBox="-12 -30 24 32"><path d="M0,0C-3,-8 -10,-12 -10,-19A10,10 0 1 1 10,-19C10,-12 3,-8 0,0Z"/><circle cy="-19" r="4"/></svg>
      <p class="live-map-dest"><svg viewBox="-10 -10 20 20"><path d="M0,-9L7,8L0,4L-7,8Z"/></svg><b></b><span></span></p>
      <div class="live-map-turn" role="status"><svg viewBox="-13 -13 26 26"><path/></svg><p><b></b><span></span><i></i></p></div>
      <svg class="live-map-here" viewBox="-16 -16 32 32"><path d="M0,-13L9,10L0,5L-9,10Z"/></svg>
      <p class="live-map-text" role="status"></p><p class="live-map-credit">${CREDIT}</p>
      <button class="live-map-north" aria-label="地図の向き"><svg viewBox="-16 -16 32 32"><circle r="15"/><g><path d="M0,-12L6,0H-6Z" class="n"/><path d="M0,12L6,0H-6Z"/></g></svg></button>
      <button class="live-map-voice" aria-label="音声案内"><svg viewBox="-16 -16 32 32"><circle r="15"/><path d="M-9,-3H-5L0,-8V8L-5,3H-9Z" class="box"/><path d="M4,-4Q7,0 4,4M7,-7Q12,0 7,7" class="wave"/><path d="M4,-4L11,4M11,-4L4,4" class="mute"/></svg></button>`;
    this.here = box.querySelector('.live-map-here');
    this.text = box.querySelector('.live-map-text');
    this.needle = box.querySelector('.live-map-north g');
    this.button = box.querySelector('.live-map-north');
    this.pin = box.querySelector('.live-map-pin');
    this.chip = box.querySelector('.live-map-dest');
    this.dest = null;
    this.turn = box.querySelector('.live-map-turn');
    this.turnShown = '';
    this.#drawTurn(null);
    this.#hold(hold);
    this.map = null;
    this.zoom = null;
    this.bearing = 0;
    this.drawnAt = 0;
    this.retryAt = 0;
    this.north = false;
    try { this.north = localStorage.getItem(NORTH) === 'on'; } catch { /* 毎回、進行方向が上から始まる */ }
    this.button.setAttribute('aria-pressed', this.north);
    this.button.onclick = (e) => {
      e.stopPropagation(); // ページの切り替えやメニューを動かさない
      this.north = !this.north;
      this.button.setAttribute('aria-pressed', this.north);
      try { localStorage.setItem(NORTH, this.north ? 'on' : 'off'); } catch { /* 今回だけ使う */ }
    };
  }

  #hold(hold) {
    let timer = 0, from = null, held = false;
    const stop = () => { clearTimeout(timer); from = null; };
    this.box.addEventListener('pointerdown', (e) => {
      stop();
      held = false;
      if (!this.map || !e.isPrimary || e.target.closest('button')) return;
      from = [e.clientX, e.clientY];
      timer = setTimeout(() => {
        const r = this.box.getBoundingClientRect(), p = this.map.unproject([from[0] - r.left, from[1] - r.top]);
        held = true;
        hold({ name: '地図で選んだ場所', lat: p.lat, lon: p.lng });
      }, 600);
    });
    this.box.addEventListener('pointermove', (e) => { if (from && Math.hypot(e.clientX - from[0], e.clientY - from[1]) > 10) stop(); });
    for (const type of ['pointerup', 'pointercancel', 'pointerleave']) this.box.addEventListener(type, stop);
    this.box.addEventListener('contextmenu', (e) => e.preventDefault());
    // 長押しの終わりを、タップとして扱わない
    this.box.addEventListener('click', (e) => { if (held) { held = false; e.stopImmediatePropagation(); } }, true);
  }

  // points: [[経度, 緯度]…] か null
  setRoute(points, credit) {
    this.route = points;
    this.box.classList.toggle('routed', !!points);
    this.box.querySelector('.live-map-credit').textContent = points ? `${credit} | ${CREDIT}` : CREDIT;
    this.map?.getSource('route')?.setData(line(points));
  }

  #drawDest(at, left, note) {
    const { dest } = this;
    this.chip.style.display = dest ? '' : 'none';
    this.pin.style.display = 'none';
    if (!dest) return;
    const { m, deg } = toward(at, dest);
    const text = m < 40 ? '到着' : left ? `${distanceText(left.m)}${left.time ? `・約${left.time}` : ''}` : `直線${distanceText(m)}`;
    const name = note || (left?.off ? 'ルートから外れています' : dest.name);
    if (this.chip.children[1].textContent !== text) this.chip.children[1].textContent = text;
    if (this.chip.children[2].textContent !== name) this.chip.children[2].textContent = name;
    this.chip.firstChild.firstChild.setAttribute('transform', `rotate(${deg - this.bearing})`);
    const p = this.map.project([dest.lon, dest.lat]);
    if (m > 50000 || p.x < 0 || p.y < 0 || p.x > this.box.clientWidth || p.y > this.box.clientHeight + 30) return;
    this.pin.style.display = '';
    this.pin.style.left = `${p.x}px`;
    this.pin.style.top = `${p.y}px`;
  }

  // 次に曲がる向き・距離・道の名前
  #drawTurn(next, kmh) {
    const near = !!next && isNear(next.m, kmh);
    const shown = next ? [next.shape, turnDistance(next.m), next.text, next.name, next.then, near].join('|') : 'none';
    if (shown === this.turnShown) return;
    this.turnShown = shown;
    this.turn.style.display = next ? '' : 'none';
    if (!next) return;
    this.turn.classList.toggle('near', near);
    this.turn.querySelector('path').setAttribute('d', turnPath(next.shape));
    this.turn.querySelector('b').textContent = turnDistance(next.m);
    this.turn.querySelector('span').textContent = next.name ? `${next.text} ${next.name}` : next.text;
    this.turn.querySelector('i').textContent = next.then && `その先 ${next.then}`;
  }

  say(text) { if (this.text.textContent !== text) this.text.textContent = text; }

  async #open(at, now) {
    if (this.opening || now < this.retryAt) return;
    this.opening = true;
    try {
      const [lib, info] = await Promise.all([load(), fetch(`${HOST}/planet`, { signal: AbortSignal.timeout(15000) }).then((r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })]);
      const { tiles, minzoom, maxzoom } = info;
      const map = new lib.Map({
        container: this.box.querySelector('.live-map-canvas'),
        style: mapStyle({ type: 'vector', tiles, minzoom, maxzoom }, `${HOST}/fonts/{fontstack}/{range}.pbf`),
        center: [at.lon, at.lat], zoom: 16, interactive: false, attributionControl: false, fadeDuration: 0,
        pixelRatio: Math.min(2, devicePixelRatio || 1), maxTileCacheSize: 30, localIdeographFontFamily: "'Hiragino Sans', sans-serif",
      });
      map.on('error', (e) => { this.problem = e.error?.message ?? 'error'; }); // 圏外など。読めた範囲だけ表示する
      map.getCanvas().repaint = () => map.redraw(); // 画面の撮影で、消える前の絵を取り出すため
      map.once('load', () => map.getSource('route').setData(line(this.route)));
      this.map = map;
      this.problem = '';
    } catch (e) {
      this.problem = e?.message ?? String(e);
      this.retryAt = Date.now() + RETRY_MS;
    }
    this.opening = false;
  }

  // at: Follower.step() の値（まだ測位できていなければ null）、note: 地図を出せない理由
  draw(at, kmh, note, now = Date.now(), left = null, routeNote = '') {
    if (now - this.drawnAt < FRAME_MS) return;
    const dt = Math.min(1, (now - this.drawnAt) / 1000);
    this.drawnAt = now;
    this.here.style.display = at && this.map ? '' : 'none';
    if (!at || !this.map) this.#drawTurn(null);
    if (!at || !this.map) this.chip.style.display = this.pin.style.display = 'none';
    if (!at) { this.say(note || 'GPS待ち…'); return; }
    if (!this.map) {
      this.say(this.problem ? '地図を読み込めません' : '地図を準備中…');
      this.#open(at, now);
      return;
    }
    this.say('');
    const want = this.north ? 0 : at.heading ?? 0;
    this.bearing += wrap(want - this.bearing) * (1 - Math.exp(-dt / 0.25));
    this.zoom ??= zoomFor(kmh);
    this.zoom += (zoomFor(kmh) - this.zoom) * (1 - Math.exp(-dt / 1.5));
    const top = this.north ? 0 : this.box.clientHeight * 0.36; // 進行方向が上のときは、前を広く見せる
    const key = [at.lat.toFixed(6), at.lon.toFixed(6), this.bearing.toFixed(1), this.zoom.toFixed(2), top].join();
    if (key !== this.key) { // 停車中は描き直さない
      this.key = key;
      this.map.jumpTo({ center: [at.lon, at.lat], bearing: this.bearing, zoom: this.zoom, padding: { top, bottom: 0, left: 0, right: 0 } });
    }
    this.#drawDest(at, left, routeNote);
    this.#drawTurn(this.dest ? left?.next : null, kmh);
    this.here.style.top = `calc(50% + ${top / 2}px)`;
    this.here.firstChild.setAttribute('transform', `rotate(${(at.heading ?? 0) - this.bearing})`);
    this.here.classList.toggle('lost', at.lost);
    this.needle.setAttribute('transform', `rotate(${-this.bearing})`);
  }
}
