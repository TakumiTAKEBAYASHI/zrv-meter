// 走行中の地図。表示している間だけ、周辺の地図データを OpenFreeMap から読み込む（場所が配信元に伝わる）
import { zoomFor } from './follow.js';
import { CREDIT, MARKS, THEMES, mapStyle } from './map-style.js';
import { distanceText, toward } from './places.js';
import { themeAt } from './sun.js';
import { RoadPanel } from './highway-panel.js';
import { onBand } from './slide.js';
import { fit, leans, scene } from './fit.js';
import { mapIcons } from './map-icons.js';
import { LANE_DEG, lanesSoon } from './lanes.js';
import { isNear, lanePath, turnDistance, turnPath } from './turns.js';

const HOST = 'https://tiles.openfreemap.org';
const FRAME_MS = 66; // 描き直しの間隔。メーターとBluetoothの処理を優先する
const RETRY_MS = 10000;
// 自車の矢印。左右の面の明るさを変えて、立体に見せる
const HERE = `<g><defs>
  <linearGradient id="here-left" x2="0" y2="1"><stop offset="0" stop-color="#ff7a6b"/><stop offset="1" stop-color="#ff3324"/></linearGradient>
  <linearGradient id="here-right" x2="0" y2="1"><stop offset="0" stop-color="#d41a10"/><stop offset="1" stop-color="#8f0d08"/></linearGradient>
  <radialGradient id="here-glow"><stop offset="0" stop-color="#ff4a3d" stop-opacity=".75"/><stop offset=".55" stop-color="#ff4a3d" stop-opacity=".28"/><stop offset="1" stop-color="#ff4a3d" stop-opacity="0"/></radialGradient>
</defs><circle r="24" fill="url(#here-glow)"/><path class="shade" d="M0,-11.8L12.5,16.2L0,10.2L-12.5,16.2Z"/><path class="edge" d="M0,-16L12.5,12L0,6L-12.5,12Z"/>
<path d="M0,-16V6L-12.5,12Z" fill="url(#here-left)"/><path d="M0,-16V6L12.5,12Z" fill="url(#here-right)"/></g>`;
const LIB = new URL('../vendor/maplibre/', import.meta.url);
const NORTH = 'zrv-map-north', TILT = 'zrv-map-3d', COLOR = 'zrv-map-color', SOLID = 'zrv-map-buildings';
const COLORS = ['auto', 'light', 'dusk', 'dark'];
const SUN_MS = 60000; // 自動のとき、色を見直す間隔
const RETURN_MS = 15000; // 指で動かした地図を、走行中に自車へ戻すまでの時間
const ZOOM = [5, 19]; // 指で変えられる縮尺の範囲
const SIGNAL_M = 3000, REFILL_M = 1000; // 地図に渡す信号の範囲と、入れ直すまでの移動
const NAMED = new Set(['round', 'back', 'goal']); // 矢印だけでは伝わらないので、言葉も添える曲がり方
const SWAP_MS = 4000; // 目的地までの距離と時間を入れ替える間隔
const CONTROLS = 'button, .live-map-road, .live-map-ask'; // ここから始めた動きでは、地図を動かさない
const PITCH = 52; // 3Dのときの傾き（度）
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
  // signals: 信号の位置（signals.js）
  constructor(box, hold, signals = null) {
    this.box = box;
    this.signals = signals;
    box.innerHTML = `<div class="live-map-canvas"></div><div class="live-map-haze"></div>
      <svg class="live-map-pin" viewBox="-12 -30 24 32"><path d="M0,0C-3,-8 -10,-12 -10,-19A10,10 0 1 1 10,-19C10,-12 3,-8 0,0Z"/><circle cy="-19" r="4"/></svg>
      <div class="live-map-guide"><p class="live-map-dest"><svg viewBox="-10 -10 20 20"><path d="M0,-9L7,8L0,4L-7,8Z"/></svg><b><i></i><i></i></b><span></span></p>
      <div class="live-map-turn" role="status"><div class="live-map-lanes" role="img"></div><svg class="live-map-arrow" viewBox="-13 -13 26 26"><path/></svg><p><b></b><span></span><i></i></p></div></div>
      <i class="live-map-grip"></i>
      <div class="live-map-zoom"><button aria-label="地図を縮小" data-step="-1"><svg viewBox="-12 -12 24 24"><path d="M-7,0H7"/></svg></button><button aria-label="地図を拡大" data-step="1"><svg viewBox="-12 -12 24 24"><path d="M-7,0H7M0,-7V7"/></svg></button></div>
      <button class="live-map-back" hidden><svg viewBox="-12 -12 24 24"><path d="M0,-9L7,8L0,4L-7,8Z"/></svg>現在地</button>
      <svg class="live-map-here" viewBox="-24 -24 48 48">${HERE}</svg>
      <p class="live-map-text" role="status"></p><p class="live-map-credit">${CREDIT}</p>
      <div class="live-map-road" role="button" tabindex="0" aria-label="この先の施設" aria-expanded="false" hidden><p><b></b><span></span></p><ol></ol></div>
      <button class="live-map-talk" aria-label="話して探す"><svg viewBox="0 0 24 24"><path d="M10,2.5Q11,11 19.5,12Q11,13 10,21.5Q9,13 0.5,12Q9,11 10,2.5Z"/><path d="M19.2,1.8Q19.6,5 22.8,5.4Q19.6,5.8 19.2,9Q18.8,5.8 15.6,5.4Q18.8,5 19.2,1.8Z"/></svg></button>
      <div class="live-map-picks"></div>
      <div class="live-map-ask" role="dialog" aria-label="話して探す" hidden><div><button class="ask-mic" aria-label="話す"><svg viewBox="0 0 24 24"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5,11.5A6.5,6.5 0 0 0 18.5,11.5M12,18V21.5M8.5,21.5H15.5"/></svg></button><p role="status"></p><button class="ask-close" aria-label="閉じる"><svg viewBox="0 0 24 24"><path d="M6,6L18,18M18,6L6,18"/></svg></button></div><ol></ol></div>
      <button class="live-map-north" aria-label="地図の向き"><svg viewBox="-16 -16 32 32"><circle r="15"/><g><path d="M0,-12L6,0H-6Z" class="n"/><path d="M0,12L6,0H-6Z"/></g></svg></button>
      <button class="live-map-tilt" aria-label="地図の見え方"><span></span></button>
      <button class="live-map-theme" aria-label="地図の色"><svg viewBox="-16 -16 32 32"><circle r="15"/><text y="4" text-anchor="middle" class="auto">自動</text><path d="M0,-4.5A4.5,4.5 0 1 1 0,4.5A4.5,4.5 0 1 1 0,-4.5ZM0,-10V-7M0,7V10M-10,0H-7M7,0H10M-7,-7L-5,-5M5,5L7,7M-7,7L-5,5M5,-5L7,-7" class="light"/><path d="M0,-8A8,8 0 0 1 0,8Z" class="dusk"/><path d="M0,8A8,8 0 0 1 0,-8" class="dusk rim"/><path d="M3,-8A8.5,8.5 0 1 0 8,4A7,7 0 0 1 3,-8Z" class="dark"/></svg></button>
      <button class="live-map-voice" aria-label="音声案内"><svg viewBox="-16 -16 32 32"><circle r="15"/><path d="M-9,-3H-5L0,-8V8L-5,3H-9Z" class="box"/><path d="M4,-4Q7,0 4,4M7,-7Q12,0 7,7" class="wave"/><path d="M4,-4L11,4M11,-4L4,4" class="mute"/></svg></button>`;
    this.here = box.querySelector('.live-map-here');
    this.text = box.querySelector('.live-map-text');
    this.needle = box.querySelector('.live-map-north g');
    this.button = box.querySelector('.live-map-north');
    this.pin = box.querySelector('.live-map-pin');
    this.guide = box.querySelector('.live-map-guide'); // 上に目的地、下に次の曲がり角
    this.chip = box.querySelector('.live-map-dest');
    this.road = new RoadPanel(box.querySelector('.live-map-road'));
    this.dest = null;
    this.turn = box.querySelector('.live-map-turn');
    this.turnShown = '';
    this.#drawTurn(null);
    this.pan = null; // 指で動かしている間の { lon, lat, bearing, at: 最後に触った時刻, back: 自車へ戻る途中か, follow: 縮尺だけ変えて自車を追うか, zoom: ボタンで決めた縮尺, over: 候補の全体を写しているか, pad: そのときの余白 }
    this.backButton = box.querySelector('.live-map-back');
    this.backButton.onclick = (e) => { e.stopPropagation(); this.#back(); };
    for (const b of box.querySelectorAll('.live-map-zoom button')) b.onclick = (e) => { e.stopPropagation(); this.#step(Number(b.dataset.step)); };
    this.picks = []; // 番号のピンを立てた候補
    this.pickBox = box.querySelector('.live-map-picks');
    this.#hold(hold);
    this.#drag();
    this.map = null;
    this.zoom = null;
    this.bearing = 0;
    this.drawnAt = 0;
    this.retryAt = 0;
    this.north = false;
    try { this.north = localStorage.getItem(NORTH) === 'on'; } catch { /* 毎回、進行方向が上から始まる */ }
    this.tilt = true; // 広げた地図を3Dにするか。北が上のときは、いつも真上から
    try { this.tilt = localStorage.getItem(TILT) !== 'off'; } catch { /* 毎回3Dから始まる */ }
    this.solid = true; // 3Dのとき、建物を立体で描くか
    try { this.solid = localStorage.getItem(SOLID) !== 'off'; } catch { /* 毎回オンから始まる */ }
    this.pitch = 0;
    this.tiltButton = box.querySelector('.live-map-tilt');
    this.#view();
    this.color = 'auto'; // 選んだ色。自動なら太陽の高さで決める
    try { this.color = localStorage.getItem(COLOR) ?? 'auto'; } catch { /* 毎回、自動から */ }
    if (!COLORS.includes(this.color)) this.color = 'auto';
    this.#recolor(null);
    box.querySelector('.live-map-theme').onclick = (e) => {
      e.stopPropagation();
      this.color = COLORS[(COLORS.indexOf(this.color) + 1) % COLORS.length];
      this.#recolor(this.last);
      try { localStorage.setItem(COLOR, this.color); } catch { /* 今回だけ使う */ }
    };
    this.button.onclick = (e) => {
      e.stopPropagation(); // ページの切り替えやメニューを動かさない
      this.#view(!this.north, this.tilt);
    };
    this.tiltButton.onclick = (e) => {
      e.stopPropagation();
      if (this.north) this.#view(false, true); else this.#view(false, !this.tilt);
    };
  }

  setSolid(on) {
    this.solid = on; // 次に描くときに切り替わる
    try { localStorage.setItem(SOLID, on ? 'on' : 'off'); } catch { /* 今回だけ使う */ }
  }

  #recolor(at, now = Date.now()) {
    this.sunAt = now;
    const button = this.box.querySelector('.live-map-theme'), theme = this.color === 'auto' ? themeAt(now, at) : this.color;
    button.dataset.color = this.color;
    button.setAttribute('aria-label', `地図の色: ${this.color === 'auto' ? '自動・' : ''}${THEMES[theme].name}`);
    if (theme !== this.theme) this.#paint(theme);
  }

  // 色だけを塗り替える。地図のデータは読み直さない
  #paint(theme) {
    this.theme = theme;
    this.box.dataset.theme = theme;
    if (!this.painted) return; // 準備中なら、できたときに塗る
    for (const { id, paint } of mapStyle(null, '', theme).layers) for (const [k, v] of Object.entries(paint)) this.map.setPaintProperty(id, k, v);
  }

  #view(north = this.north, tilt = this.tilt) {
    Object.assign(this, { north, tilt });
    if (this.pan) this.pan.bearing = north ? 0 : this.last?.heading ?? 0;
    this.button.setAttribute('aria-pressed', north);
    this.tiltButton.firstChild.textContent = tilt && !north ? '3D' : '2D'; // 今の見え方
    try { localStorage.setItem(NORTH, north ? 'on' : 'off'); localStorage.setItem(TILT, tilt ? 'on' : 'off'); } catch { /* 今回だけ使う */ }
  }

  // 広げた地図の、下の帯より上に触ったか（指で地図を動かすところ）。それ以外は、画面を切り替えるスワイプに使う
  onMap(e) {
    return !!this.map && !!this.last && !this.#behind() && this.box.classList.contains('on') && Number(this.box.style.opacity) === 1 && !onBand(this.box, e.clientX, e.clientY);
  }

  // 円のデザインの背景に出しているか。このときは、指で動かしたり長押ししたりできない
  #behind() { return this.box.classList.contains('behind'); }

  #band() { return parseFloat(this.box.style.getPropertyValue('--band')) || 0; }

  // 1本指で動かし、2本指で拡大・縮小する。触った地点が、指の下に残るようにする
  #drag() {
    const fingers = new Map(); // 触っている指の、最後の位置
    let start = null;
    const grip = () => {
      const [a, b = a] = fingers.values();
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, gap: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)) };
    };
    this.box.addEventListener('pointerdown', (e) => {
      if (e.isPrimary) fingers.clear();
      if (e.button || !this.onMap(e) || e.target.closest(CONTROLS)) return;
      if (fingers.size !== (e.isPrimary ? 0 : 1)) return; // 3本目と、帯に触っているときの2本目は使わない
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (e.isPrimary) start = { x: e.clientX, y: e.clientY };
    });
    addEventListener('pointermove', (e) => {
      const finger = fingers.get(e.pointerId);
      if (!finger) return;
      if (start) {
        if (fingers.size < 2 && Math.hypot(e.clientX - start.x, e.clientY - start.y) < 10) return;
        start = null;
        const c = this.map.getCenter();
        this.pan = { lon: c.lng, lat: c.lat, bearing: this.bearing, pad: this.pan?.pad };
      }
      if (!this.pan) return;
      Object.assign(this.pan, { at: Date.now(), back: false, zoom: null });
      this.backButton.hidden = false;
      const r = this.box.getBoundingClientRect(), spot = (g) => this.map.unproject([g.x - r.left, g.y - r.top]);
      const old = grip(), want = spot(old);
      Object.assign(finger, { x: e.clientX, y: e.clientY });
      const now = grip();
      if (fingers.size > 1) this.zoom = Math.max(ZOOM[0], Math.min(ZOOM[1], this.zoom + Math.log2(now.gap / old.gap)));
      for (let i = 0; i < 2; i++) { // 広い範囲では1回で合わないので、もう一度合わせる
        this.#camera(this.last);
        const got = spot(now);
        this.pan.lon += want.lng - got.lng;
        this.pan.lat = Math.max(-85, Math.min(85, this.pan.lat + want.lat - got.lat));
      }
      this.#camera(this.last);
    });
    const end = (e) => { fingers.delete(e.pointerId); };
    addEventListener('pointerup', end);
    addEventListener('pointercancel', end);
  }

  // ボタンでの拡大・縮小。地図を動かしていなければ、自車を追ったまま縮尺だけを変える
  #step(by) {
    if (!this.map || !this.last || this.zoom == null) return;
    if (!this.pan || this.pan.back) this.pan = { lon: this.last.lon, lat: this.last.lat, bearing: this.bearing, follow: true };
    this.pan.over = false;
    const zoom = Math.max(ZOOM[0], Math.min(ZOOM[1], (this.pan.zoom ?? this.zoom) + by));
    Object.assign(this.pan, { zoom, at: Date.now() });
    this.backButton.hidden = false;
  }

  // 候補を番号のピンで示し、自車と一緒に真上から写す。空なら元に戻す。choose: (候補) => {}
  overview(places, choose) {
    const was = this.picks.length;
    this.picks = places;
    this.pickBox.replaceChildren(...places.map((p, i) => {
      const b = document.createElement('button');
      b.innerHTML = `<svg viewBox="-34 -34 68 68"><g><path d="M0,0C-3,-8 -11,-12 -11,-20A11,11 0 1 1 11,-20C11,-12 3,-8 0,0Z"/><text y="4.8" text-anchor="middle">${i + 1}</text></g></svg>`;
      b.setAttribute('aria-label', `${i + 1} ${p.name}`);
      b.style.display = 'none';
      b.style.zIndex = places.length - i;
      b.onclick = (e) => { e.stopPropagation(); choose(p); };
      return b;
    }));
    if (places.length && this.map && this.last) {
      const c = this.map.getCenter();
      this.pan = { lon: c.lng, lat: c.lat, bearing: 0, at: Date.now(), over: true, pad: this.pad };
      this.backButton.hidden = true;
    } else if (was) this.#back();
  }

  // 候補の全体を写すときの、中心・縮尺・余白。左のボタン・右の候補・曲がり角の案内・下の帯をよける
  #whole(at, bottom) {
    const { clientWidth: w, clientHeight: h } = this.box, card = this.box.querySelector('.live-map-ask'), r = card.getBoundingClientRect();
    const right = r.width ? w - (r.left - this.box.getBoundingClientRect().left) + 26 : 30;
    const pad = { left: 82, right, top: Math.max(62, this.guide.offsetHeight + 22), bottom: bottom + 44 };
    return { pad, ...fit(scene(at, this.picks), w - pad.left - pad.right, h - pad.top - pad.bottom, [ZOOM[0], 16]) };
  }

  #back() {
    this.backButton.hidden = true;
    if (!this.pan || this.pan.back) return;
    Object.assign(this.pan, { back: true, dLon: this.pan.lon - this.last.lon, dLat: this.pan.lat - this.last.lat });
  }

  // 地図の中での位置（px）。傾けた地図で後ろにあり、正しく投影できない場所は null
  #spot(lon, lat) {
    const p = this.map.project([lon, lat]), q = this.map.unproject(p);
    return Math.hypot(q.lng - lon, q.lat - lat) < 1e-3 + Math.hypot(lon - this.map.getCenter().lng, lat - this.map.getCenter().lat) * 0.01 ? p : null;
  }

  #camera(at) {
    const { lon, lat } = this.pan ?? at, { top, bottom, left, right } = this.pad;
    const key = [lat.toFixed(6), lon.toFixed(6), this.bearing.toFixed(1), this.zoom.toFixed(2), this.pitch.toFixed(1), top, bottom, left, right].join();
    if (key !== this.key) { // 停車中は描き直さない
      this.key = key;
      this.map.jumpTo({ center: [lon, lat], bearing: this.bearing, zoom: this.zoom, pitch: this.pitch, padding: this.pad });
    }
    this.#drawMarks(lat, lon);
    const p = this.pan && !this.pan.follow && this.#spot(at.lon, at.lat);
    this.here.style.display = this.pan && !this.pan.follow && !p ? 'none' : '';
    this.here.style.left = p ? `${p.x}px` : '';
    this.here.style.top = p ? `${p.y}px` : `calc(50% + ${(top - bottom) / 2}px)`;
    this.#drawPin(at);
    const spots = this.picks.map((s) => this.#spot(s.lon, s.lat)), lean = leans(spots);
    spots.forEach((q, i) => {
      const { style, firstChild: { firstChild: g } } = this.pickBox.children[i];
      g.setAttribute('transform', `rotate(${lean[i]})`);
      g.lastChild.setAttribute('transform', `translate(0 -20) rotate(${-lean[i]})`); // 番号はまっすぐに
      style.display = q ? '' : 'none';
      if (q) { style.left = `${q.x}px`; style.top = `${q.y}px`; }
    });
  }

  // 信号と店の印。小さい地図には出さない。信号は、見ているところの周りだけを地図に渡す
  #drawMarks(lat, lon) {
    const show = this.box.classList.contains('wide');
    if (!this.painted) return;
    if (show !== this.marksShown) { this.marksShown = show; for (const id of MARKS) this.map.setLayoutProperty(id, 'visibility', show ? 'visible' : 'none'); }
    if (!show || !this.signals?.points || (this.filled && toward(this.filled, { lat, lon }).m < REFILL_M)) return;
    this.filled = { lat, lon };
    this.map.getSource('signals').setData({ type: 'FeatureCollection', features: this.signals.around(lat, lon, SIGNAL_M)
      .map(({ s }) => ({ type: 'Feature', properties: { name: s.name }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })) });
  }

  #hold(hold) {
    let timer = 0, from = null, held = false;
    const stop = () => { clearTimeout(timer); from = null; };
    this.box.addEventListener('pointerdown', (e) => {
      stop();
      held = false;
      if (!this.map || this.#behind() || !e.isPrimary || e.target.closest(CONTROLS)) return;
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

  // 目的地までの距離と時間（交互に出す）、名前。ルートがないときは、直線距離と向きの矢印
  #drawDest(at, left, note, now) {
    const { dest } = this;
    this.guide.style.display = dest ? '' : 'none';
    if (!dest) return;
    const { m, deg } = toward(at, dest);
    const there = m < 40, time = (!there && left?.time) || '';
    const texts = [there ? '到着' : left ? distanceText(left.m) : `直線${distanceText(m)}`, time];
    const name = note || (left?.off ? 'ルートから外れています' : dest.name);
    const [, far, label] = this.chip.children, turn = time ? Math.floor(now / SWAP_MS) % 2 : 0;
    [...far.children].forEach((n, i) => {
      if (n.textContent !== texts[i]) n.textContent = texts[i];
      n.classList.toggle('on', i === turn);
    });
    if (label.textContent !== name) label.textContent = name;
    this.chip.classList.toggle('straight', !left && !there);
    this.chip.firstChild.firstChild.setAttribute('transform', `rotate(${deg - this.bearing})`);
  }

  #drawPin(at) {
    const { dest } = this;
    this.pin.style.display = 'none';
    if (!dest || (!this.pan && toward(at, dest).m > 50000)) return;
    const p = this.#spot(dest.lon, dest.lat);
    if (!p || p.x < 0 || p.y < 0 || p.x > this.box.clientWidth || p.y > this.box.clientHeight + 30) return;
    this.pin.style.display = '';
    this.pin.style.left = `${p.x}px`;
    this.pin.style.top = `${p.y}px`;
  }

  // 次に曲がる向き・距離・道の名前
  #drawTurn(next, kmh) {
    const near = !!next && isNear(next.m, kmh);
    const shown = next ? [next.shape, turnDistance(next.m), next.text, next.name, next.cross, next.then, near, !!next.lanes && lanesSoon(next.m, kmh)].join('|') : 'none';
    if (shown === this.turnShown) return;
    this.turnShown = shown;
    this.turn.style.display = next ? '' : 'none';
    if (!next) return;
    this.turn.classList.toggle('near', near);
    this.turn.querySelector('.live-map-arrow path').setAttribute('d', turnPath(next.shape));
    this.#drawLanes(next.lanes && lanesSoon(next.m, kmh) ? next.lanes : null);
    this.turn.querySelector('b').textContent = turnDistance(next.m);
    this.turn.querySelector('span').textContent = next.cross || (NAMED.has(next.shape) ? next.name && `${next.text} ${next.name}` : next.name) || next.text; // 向きは矢印で分かるので、名前を大きく出す
    this.turn.querySelector('i').textContent = [next.cross && next.name && `${next.name}へ`, next.then && `その先 ${next.then}`].filter(Boolean).join('・');
  }

  // 車線ごとの矢印。使う車線だけ白く、ほかは薄く
  #drawLanes(lanes) {
    const box = this.turn.querySelector('.live-map-lanes');
    this.turn.classList.toggle('laned', !!lanes);
    box.innerHTML = (lanes ?? []).map(({ all, on }) => {
      const each = [...all].sort((a, b) => (a === on) - (b === on)); // 使う矢印を上に重ねる
      const x = all.length === 1 ? -Math.sin((LANE_DEG[all] * Math.PI) / 180) * 4 : 0; // 1つだけの曲がる矢印は、真ん中に寄せる
      return `<svg viewBox="-12 -13 24 26"><g transform="translate(${x.toFixed(1)} 0)">${each.map((l) => `<path d="${lanePath(LANE_DEG[l])}"${l === on ? ' class="on"' : ''}/>`).join('')}</g></svg>`;
    }).join('');
    if (lanes) box.setAttribute('aria-label', `走る車線: 左から${lanes.flatMap((l, i) => (l.on ? [i + 1] : [])).join('・')}番目（全${lanes.length}車線）`);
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
        style: mapStyle({ type: 'vector', tiles, minzoom, maxzoom }, `${HOST}/fonts/{fontstack}/{range}.pbf`, this.theme),
        center: [at.lon, at.lat], zoom: 16, interactive: false, attributionControl: false, fadeDuration: 0,
        pixelRatio: Math.min(2, devicePixelRatio || 1), maxTileCacheSize: 30, localIdeographFontFamily: "'Hiragino Sans', sans-serif",
      });
      map.on('error', (e) => { this.problem = e.error?.message ?? 'error'; }); // 圏外など。読めた範囲だけ表示する
      map.getCanvas().repaint = () => map.redraw(); // 画面の撮影で、消える前の絵を取り出すため
      map.once('style.load', () => { for (const [id, image] of Object.entries(mapIcons())) map.addImage(id, image, { pixelRatio: 2 }); map.getSource('route').setData(line(this.route)); this.painted = true; this.#paint(this.theme); }); // 周りの地図が届くのを待たずに、ルートを出す
      map.once('load', () => this.box.classList.add('ready'));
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
    if (!at || !this.map) this.guide.style.display = this.pin.style.display = 'none';
    if (!at) { this.say(note || 'GPS待ち…'); return; }
    if (!this.last || now - this.sunAt > SUN_MS) this.#recolor(at, now);
    this.last = at;
    if (!this.map) {
      this.say(this.problem ? '地図を読み込めません' : '地図を準備中…');
      this.#open(at, now);
      return;
    }
    this.say('');
    const wide = this.box.classList.contains('wide');
    if (this.pan && (!wide || this.#behind())) { this.pan = null; this.backButton.hidden = true; }
    const { pan } = this;
    if (pan && !pan.back && !pan.pad && kmh > 5 && now - pan.at > RETURN_MS) this.#back();
    if (pan?.back) {
      const k = Math.exp(-dt / 0.15);
      pan.dLon *= k;
      pan.dLat *= k;
      pan.lon = at.lon + pan.dLon;
      pan.lat = at.lat + pan.dLat;
      if (Math.hypot(pan.dLon, pan.dLat) < 1e-5 && Math.abs(zoomFor(kmh) - this.zoom) < 0.05) this.pan = null;
    }
    const whole = this.pan?.over && !this.pan.back ? this.#whole(at, this.#band()) : null;
    if (whole) { // なめらかに寄せる
      const k = 1 - Math.exp(-dt / 0.18);
      this.pan.lon += (whole.lon - this.pan.lon) * k;
      this.pan.lat += (whole.lat - this.pan.lat) * k;
      Object.assign(this.pan, { zoom: whole.zoom, pad: whole.pad });
    }
    const free = this.pan && !this.pan.back; // 動かしている間は、向きと縮尺を保つ
    if (free && this.pan.follow) Object.assign(this.pan, { lon: at.lon, lat: at.lat });
    const want = free && !this.pan.follow ? this.pan.bearing : this.north ? 0 : at.heading ?? 0;
    this.bearing += wrap(want - this.bearing) * (1 - Math.exp(-dt / 0.25));
    this.zoom ??= zoomFor(kmh);
    if (free) this.zoom += ((this.pan.zoom ?? this.zoom) - this.zoom) * (1 - Math.exp(-dt / 0.12));
    else this.zoom += (zoomFor(kmh) - this.zoom) * (1 - Math.exp(-dt / (this.pan ? 0.25 : 1.5)));
    const bottom = this.#band();
    const top = this.north ? 0 : (this.box.clientHeight - bottom) * (wide ? 0.46 : 0.36); // 進行方向が上のときは、前を広く見せる
    const pitch = wide && this.tilt && !this.north && !(free && this.pan.pad) ? PITCH : 0;
    this.pitch = Math.abs(pitch - this.pitch) < 0.2 || !wide ? pitch : this.pitch + (pitch - this.pitch) * (1 - Math.exp(-dt / 0.2));
    this.box.classList.toggle('tilted', pitch > 0);
    const towers = this.solid && this.pitch > 1; // 真上から見るときは、立体の建物を描かない
    if (this.painted && towers !== this.towers) { this.towers = towers; this.map.setLayoutProperty('tower', 'visibility', towers ? 'visible' : 'none'); }
    const pad = (free && this.pan.pad) || { top, bottom, left: 0, right: 0 }, ease = this.pad && this.pan && (this.pan.pad || this.pan.back) ? 1 - Math.exp(-dt / 0.18) : 1;
    this.pad = Object.fromEntries(Object.entries(pad).map(([k, v]) => [k, ease === 1 || Math.abs(v - this.pad[k]) < 0.5 ? v : this.pad[k] + (v - this.pad[k]) * ease]));
    this.#camera(at);
    this.#drawDest(at, left, routeNote, now);
    this.#drawTurn(this.dest ? left?.next : null, kmh);
    this.here.firstChild.setAttribute('transform', `rotate(${(at.heading ?? 0) - this.bearing})`);
    this.here.classList.toggle('lost', at.lost);
    this.needle.setAttribute('transform', `rotate(${-this.bearing})`);
  }
}
