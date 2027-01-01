// 記録した走行を、メーターと地図を並べて再生する
import { METRICS, lampsFrom, toDisplay } from './metrics.js';
import { buildCluster } from './cluster.js';
import { showPhoto } from './car.js';
import { loadPhoto } from './car-photo.js';
import { LogStore } from './recorder.js';
import { Playback, parseLog } from './playback.js';
import { MapView } from './map.js';
import { GraphView } from './graph.js';
import { shareFile } from './share.js';
import { watchInset } from './inset.js';

watchInset();

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls ?? '', textContent: text ?? '' });
const p2 = (n) => String(n).padStart(2, '0');
const clock = (ms) => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600); return `${h ? `${h}:` : ''}${h ? p2(Math.floor(s / 60) % 60) : Math.floor(s / 60)}:${p2(s % 60)}`; };
const say = (text) => { $('message').textContent = text; };

const store = new LogStore();
let play = null, time = 0, playing = false, rate = 1;

showPhoto(loadPhoto());
const updates = buildCluster($('cluster-svg'), {
  read: () => play?.motion(time) ?? null,
  state: () => (play ? 'norecord' : ''),
  start: () => {},
  calibrate: async () => '再生中は不可',
}, () => (play ? lampsFrom((pid) => play.value(pid, time)) : {}));
const map = new MapView($('map-view'));
const graph = new GraphView({ chips: $('graph-chips'), panels: $('graph-panels'), axis: $('graph-axis'), zoomIn: $('graph-in'), zoomOut: $('graph-out') },
  (t) => { setPlaying(false); seek(t); }, clock);

// ---- 一覧 ----
async function list() {
  const box = $('trips');
  try {
    const trips = (await store.list()).sort((a, b) => b.start - a.start);
    box.replaceChildren(...trips.map((trip) => {
      const item = el('li');
      const open = el('button', 'trip');
      const facts = [clock(trip.end - trip.start), `${trip.km.toFixed(1)}km`, trip.gps ? '' : 'GPSなし', trip.demo ? 'デモ' : ''];
      open.append(el('strong', '', new Date(trip.start).toLocaleString('ja-JP', { dateStyle: 'medium', timeStyle: 'short' })), el('span', '', facts.filter(Boolean).join('・')));
      open.onclick = async () => {
        say('開いています…'); // 長い記録は、位置の補正に数秒かかる
        try { show(await store.load(trip.start)); } catch (e) { say(`開けませんでした（${e.message}）`); }
      };
      const remove = el('button', 'remove', '削除');
      remove.onclick = async () => {
        if (!confirm(`${open.firstChild.textContent} の記録を削除しますか？ 元に戻せません。`)) return;
        try { await store.remove(trip.start); } catch (e) { say(`削除できませんでした（${e.message}）`); }
        list();
      };
      item.append(open, remove);
      return item;
    }));
    $('empty').hidden = trips.length > 0;
  } catch (e) {
    say(`記録を読めませんでした（${e?.message ?? '保存領域が使えません'}）`);
  }
}

// ---- 再生 ----
function show(log) {
  say('');
  play = new Playback(log);
  $('list').hidden = true;
  $('player').hidden = false;
  $('no-gps').hidden = play.places.length > 0;
  $('seek').max = play.duration;
  $('fix').hidden = !play.fused;
  $('fix').setAttribute('aria-pressed', !!play.fused);
  map.open(play);
  graph.open(play);
  seek(0);
  setPlaying(true);
}
function close() {
  setPlaying(false);
  play = null;
  $('player').hidden = true;
  $('save-panel').hidden = true;
  $('list').hidden = false;
  list();
}
function setPlaying(on) {
  playing = on;
  $('play').textContent = on ? '一時停止' : '再生';
}
function draw() {
  for (const u of updates) {
    const raw = METRICS[u.id].value((pid) => play.value(pid, time), play.supported);
    u.draw(toDisplay(METRICS[u.id], raw), raw);
  }
  $('seek').value = time;
  $('elapsed').textContent = `${clock(time)} / ${clock(play.duration)}`;
  const d = new Date(play.log.start + time);
  $('now').textContent = `${d.toLocaleDateString('ja-JP')} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}${play.log.demo ? '（デモ）' : ''}${play.estimated(time) ? '・GPSなし（推定）' : ''}`;
}
function seek(t) {
  time = Math.max(0, Math.min(play.duration, t));
  draw();
}

let last = performance.now(), drawnAt = 0;
function frame(now) {
  const dt = Math.min(500, now - last);
  last = now;
  if (play) {
    if (playing) {
      time = Math.min(play.duration, time + dt * rate);
      if (time >= play.duration) setPlaying(false);
      if (now - drawnAt > 90 || !playing) { drawnAt = now; draw(); }
    }
    map.draw(time);
    graph.draw(time);
  }
  requestAnimationFrame(frame);
}

function save() {
  const d = new Date(play.log.start);
  const name = `zrv-log_${d.getFullYear()}${p2(d.getMonth() + 1)}${p2(d.getDate())}_${p2(d.getHours())}${p2(d.getMinutes())}.txt`;
  setPlaying(false);
  shareFile(new File([JSON.stringify(play.log)], name, { type: 'text/plain' }),
    { panel: $('save-panel'), text: $('save-text'), link: $('save-link') }, '「別の方法で保存」を使ってください。');
}

$('back').onclick = close;
$('play').onclick = () => { if (!playing && time >= play.duration) seek(0); setPlaying(!playing); };
$('seek').oninput = (e) => seek(Number(e.target.value));
$('rate').onchange = (e) => { rate = Number(e.target.value); };
$('zoom-in').onclick = () => { map.zoomBy(1); $('whole').setAttribute('aria-pressed', map.all); };
$('zoom-out').onclick = () => { map.zoomBy(-1); $('whole').setAttribute('aria-pressed', map.all); };
$('whole').onclick = () => { map.showAll(!map.all); $('whole').setAttribute('aria-pressed', map.all); };
// GPSのままの位置と見比べられるようにする
$('fix').onclick = () => {
  const on = $('fix').getAttribute('aria-pressed') !== 'true';
  play.correct(on);
  $('fix').setAttribute('aria-pressed', on);
  map.refresh();
  draw();
};
// グラフを出すか。縦画面では地図の下に、横画面では地図の代わりに出す
const GRAPH = 'zrv-graph';
function showGraph(on) {
  $('stage').classList.toggle('with-graph', on);
  $('graph').setAttribute('aria-pressed', on);
}
let graphOn = true;
try { graphOn = localStorage.getItem(GRAPH) !== 'off'; } catch { /* 毎回オンから始まる */ }
showGraph(graphOn);
$('graph').onclick = () => {
  graphOn = !graphOn;
  showGraph(graphOn);
  try { localStorage.setItem(GRAPH, graphOn ? 'on' : 'off'); } catch { /* 今回だけ使う */ }
};
$('save').onclick = save;
$('save-close').onclick = () => { $('save-panel').hidden = true; };
$('file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { show(parseLog(await file.text())); } catch (err) { say(err.message); }
};
list();
requestAnimationFrame(frame);
