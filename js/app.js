import { config } from './config.js';
import { METRICS, enginePowerMethod, lampsFrom, toDisplay } from './metrics.js';
import { PIDS, formatPid, hex2, RANGE, RANGE_NAMES } from './pids.js';
import { ElmSession, Obd } from './elm.js';
import { BleTransport } from './ble.js';
import { DemoGps, DemoTransport, demoG, demoLamps, demoTires } from './demo.js';
import { GSensor } from './gforce.js';
import { Poller } from './poller.js';
import { Trip } from './trip.js';
import { buildCluster } from './cluster.js';
import { showPhoto } from './car.js';
import { cutCar, loadPhoto, savePhoto } from './car-photo.js';
import { Weather } from './weather.js';
import { LogStore, Recorder } from './recorder.js';
import { shareFile } from './share.js';
import { RANGES, ShiftProbe } from './shift-probe.js';
import { geminiKey, isGeminiKey, testGemini, understand } from './gemini.js';
import { keyForm } from './key-form.js';
import { MapAsk } from './map-ask.js';
import { QUIET, micReason, record as recordMic } from './mic.js';
import { LAMP_STEPS, LampProbe } from './lamp-probe.js';
import { Voice } from './voice.js';
import { ROUTE_CREDIT, RouteGuide, fetchRoute, minutesText } from './route.js';
import { capture } from './capture.js';
import { inset, watchInset } from './inset.js';
import { Destination } from './destination.js';
import { Follower } from './follow.js';
import { LiveMap } from './live-map.js';
import { Lanes } from './lanes.js';
import { Scenery, demoSky, sunNow } from './scenery.js';
import { Signals } from './signals.js';
import { Highway } from './highway.js';

const $ = (id) => document.getElementById(id);
const el = (tag, cls, text) => Object.assign(document.createElement(tag), { className: cls ?? '', textContent: text ?? '' });

// ---- ログ ----
const setupLog = []; // 接続手順は消えないよう別に残す
let recent = [];
let settingUp = true;
function log(text) {
  if (settingUp) setupLog.push(text);
  else { recent.push(text); if (recent.length > 80) recent = recent.slice(-80); }
  if (!$('diag').hidden) showLog();
}
const logText = () => [...setupLog, '--- 最近の通信 ---', ...recent].join('\n');
function showLog() { $('log').value = logText(); }

// ---- メーター画面 ----
const updates = [];
function build() {
  for (const w of config.layout) {
    const ids = w.metrics ?? [w.metric];
    const bad = ids.find((id) => !METRICS[id]);
    if (bad) { $('message').textContent = `config.js の項目名「${bad}」は使えません`; continue; }
    if (w.type === 'tiles') {
      const box = el('section', 'tiles');
      for (const id of ids) {
        const tile = el('div', 'tile');
        const value = el('span', 'value', '--');
        const unit = el('span', 'unit');
        tile.append(el('span', 'label', METRICS[id].label), value, unit);
        box.append(tile);
        updates.push({ id, draw: (d) => { value.textContent = d.text; unit.textContent = d.unit; } });
      }
      $('meter').append(box);
      continue;
    }
    const id = w.metric;
    const box = el('section', w.type);
    box.dataset.metric = id;
    const value = el('span', 'value', '--');
    const unit = el('span', 'unit');
    if (w.type === 'hero') {
      value.setAttribute('aria-label', METRICS[id].label);
      const range = el('span', 'range');
      const names = RANGE_NAMES.map((n) => el('span', '', n));
      range.append(...names);
      range.hidden = true;
      box.append(value, el('br'), unit, range);
      updates.push({ id: 'shiftRange', draw: (_, raw) => {
        range.hidden = raw == null;
        names.forEach((n, i) => n.classList.toggle('now', i === raw));
      } });
      updates.push({ id, draw: (d) => { value.textContent = d.text; unit.textContent = d.unit; } });
    } else {
      const label = el('span', 'label', METRICS[id].label);
      const note = el('span', 'note');
      label.append(note);
      const right = el('span');
      right.append(value, unit);
      const line = el('div', 'line');
      line.append(label, right);
      const track = el('div', 'track');
      const pos = el('div', 'fill');
      const neg = el('div', 'fill neg');
      track.append(pos);
      box.append(line, track);
      if (w.type === 'balance') {
        track.append(neg);
        const ends = el('div', 'ends');
        ends.append(el('span', '', '回生・充電'), el('span', '', '駆動'));
        box.append(ends);
      }
      updates.push({ id, draw: (d, raw, info) => {
        value.textContent = d.text;
        unit.textContent = d.unit;
        const r = Math.max(-1, Math.min(1, (raw ?? 0) / w.max));
        pos.style.transform = `scaleX(${Math.max(0, r)})`;
        neg.style.transform = `scaleX(${Math.max(0, -r)})`;
        if (id === 'rpm') {
          note.textContent = raw == null ? '' : raw > 0 ? '作動中' : 'EV';
          note.classList.toggle('ev', raw === 0);
        }
        if (id === 'enginePower') note.textContent = info.estimated ? '推定' : '';
      } });
    }
    $('meter').append(box);
  }
}

let speedAt = 0;
function draw() {
  const now = Date.now();
  const v = (pid) => poller?.get(pid, now) ?? null;
  if (poller) poller.lamps = $('cluster-svg').dataset.page === 'car' && $('cluster').getClientRects().length > 0;
  const method = obd && enginePowerMethod(obd.supported);
  const info = { estimated: !!method && method.id !== 'トルク' };
  for (const u of updates) {
    const raw = obd ? METRICS[u.id].value(v, obd.supported) : null;
    u.draw(toDisplay(METRICS[u.id], raw), raw, info);
  }
  // 新しい速度が届くたびに、Gメーターの向きの学習に使う
  const speed = isDemo ? null : poller?.values.get(0x0d);
  if (speed && speed.at !== speedAt) { speedAt = speed.at; sensor.speed(speed.at, speed.value); }
  locate();
  $('dest').disabled = dest.locked();
  dest.check();
  record(now);
  if (!$('diag').hidden) $('g-info').textContent = sensor.info();
  if (poller?.running && !busy) {
    if (poller.misses >= 5) status('error', '車両の応答なし');
    else status('live', `${isDemo ? 'デモ' : '接続中'}・毎秒${poller.rate.toFixed(1)}回`);
  }
}

// ---- 接続 ----
let trip = null; // 今回の走行の燃費。つなぎ直しても続きから数える
let transport = null, obd = null, poller = null, loop = null;
let isDemo = false, busy = false, wanted = false, wakeLock = null;

function status(state, text) {
  if ($('status').textContent !== text) $('status').textContent = text;
  $('status').dataset.state = state;
  document.body.dataset.state = state;
}
function buttons() {
  $('connect').textContent = wanted ? '切断' : 'ユニットに接続';
  $('demo').hidden = wanted;
  $('logs').hidden = wanted; // 別のページに移ると接続が切れるため
  $('scan').disabled = !poller || busy;
  $('probe').disabled = $('lamp-probe').disabled = !poller || busy;
}
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { wakeLock = null; }
}

// t: このセッションが使う接続。途中で切断されたら結果を捨てる
async function startSession(t) {
  const check = () => { if (!wanted || transport !== t) throw new Error('接続を中止しました'); };
  settingUp = true;
  setupLog.length = 0;
  recent = [];
  const session = new ElmSession(t, log);
  if (t instanceof BleTransport) {
    status('busy', 'Bluetooth接続中…');
    await t.open();
    let ok = false;
    for (const c of t.candidates) {
      check();
      try { await t.use(c); await session.reset(); ok = true; break; } catch (e) { log(`候補を変更: ${e.message}`); }
    }
    if (!ok) throw new Error('ユニットがコマンドに応答しません。診断ログを確認してください');
  }
  check();
  status('busy', '車両を確認中…');
  const next = new Obd(session);
  await next.init();
  const pids = [...new Set(updates.flatMap((u) => METRICS[u.id].pids(next.supported)))];
  await next.optimize(pids);
  await next.findRange();
  check();
  obd = next;
  poller = new Poller(obd, pids, trip);
  const missing = [...new Set(updates.map((u) => u.id))].filter((id) => {
    const need = METRICS[id].pids(obd.supported);
    return !need.length || need.some((p) => !obd.supported.has(p));
  }).map((id) => METRICS[id].label);
  const method = enginePowerMethod(obd.supported);
  $('info').textContent = [
    `対応項目 ${obd.supported.size}個`,
    `応答ECU ${obd.byEcu.size}個`,
    `問い合わせ先 ${obd.routes.map((r) => r.header).join('・')}`,
    `まとめ読み ${obd.batch ? '可' : '不可'}`,
    `エンジン出力の算出: ${method?.id ?? '不可'}`,
    missing.length ? `非対応: ${missing.join('、')}` : '',
  ].filter(Boolean).join(' / ');
  log($('info').textContent);
  settingUp = false;
}

function poll() {
  const p = poller;
  loop = p.run().catch((e) => { if (wanted && poller === p && !busy) recover(e); });
}

async function connect(next, demo) {
  if (busy) return;
  busy = true;
  isDemo = demo;
  let kept = null;
  try { kept = demo ? null : localStorage; } catch { /* 保存せずに数える */ }
  trip = new Trip(kept);
  $('message').textContent = '';
  try {
    transport = next;
    if (!demo) await transport.choose();
    wanted = true;
    buttons();
    next.onDisconnect = () => { if (wanted && transport === next && !busy) recover(new Error('Bluetoothが切断されました')); };
    await startSession(next);
    keepAwake();
    busy = false;
    poll();
    startRecording();
  } catch (e) {
    if (transport !== next) { next.close(); return; } // 途中で「切断」が押された
    busy = false;
    settingUp = true;
    log(`!! ${e.message}`);
    disconnect();
    if (e.name !== 'NotFoundError') { // 機器選択のキャンセルは無視
      status('error', '接続できませんでした');
      $('message').textContent = e.message;
    }
  }
  buttons();
}

// 一時的な切断からは自動で復帰する
async function recover(reason) {
  busy = true;
  poller?.stop();
  log(`!! ${reason.message}`);
  const t = transport;
  for (let i = 1; i <= 10 && wanted && transport === t; i++) {
    status('error', `再接続中… (${i}/10)`);
    buttons();
    await new Promise((r) => setTimeout(r, 2000));
    if (!wanted || transport !== t) return;
    try {
      await startSession(t);
      if (!wanted || transport !== t) return;
      busy = false;
      poll();
      buttons();
      return;
    } catch (e) { log(`!! ${e.message}`); }
  }
  if (!wanted || transport !== t) return;
  busy = false;
  disconnect();
  status('error', '切断されました');
  $('message').textContent = `${reason.message}。もう一度接続してください`;
}

function disconnect() {
  stopRecording();
  wanted = false;
  busy = false;
  poller?.stop();
  trip?.save();
  transport?.close();
  poller = null;
  transport = null;
  obd = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  status('idle', '未接続（右上の ≡ から接続）');
  buttons();
}

// ---- 診断 ----
async function scan() {
  const current = obd;
  busy = true;
  buttons();
  status('busy', '項目を調べています…');
  poller.stop();
  await loop;
  $('pids').replaceChildren();
  $('pids').closest('table').hidden = false;
  scanResult = [];
  for (const pid of [...current.supported].filter((p) => p <= 0xff).sort((a, b) => a - b)) {
    if (!wanted || obd !== current) return;
    const raw = await current.readRaw(pid).catch(() => null);
    const def = PIDS[pid];
    const value = !raw ? '応答なし' : def && raw.length >= def.len ? formatPid(pid, def.decode(raw)) : '';
    const cells = [hex2(pid), def?.name ?? '（未登録）', value, raw?.map(hex2).join(' ') ?? ''];
    scanResult.push(cells.join('\t'));
    const tr = el('tr');
    tr.append(...cells.map((c) => el('td', '', c)));
    $('pids').append(tr);
  }
  if (!wanted || obd !== current) return;
  busy = false;
  poll();
  buttons();
}
let scanResult = [];

watchInset();
const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};
const resultText = () => [
  `ZR-V Meter 診断結果 ${stamp()}${isDemo ? '（デモ）' : ''}`,
  poller ? `更新: 毎秒${poller.rate.toFixed(1)}回` : '',
  `画面: ${innerWidth}×${innerHeight}（端末 ${screen.width}×${screen.height}、左右の余白 ${inset.left}・${inset.right}${inset.done ? '、ブラウザーが確保' : ''}）`,
  $('info').textContent, sensor.info(), ...scanResult, probeReport, micReport, '', logText(),
].join('\n');

// ---- シフトレンジ・ランプの読み取り方を調べる ----
const PROBES = {
  shift: {
    title: 'シフトレンジ', Probe: ShiftProbe,
    steps: RANGES.map((r) => ({ id: r, name: r, skip: r[0] !== 'P', ask: `ブレーキを踏んだまま、${r.startsWith('P（') ? 'もう一度 P' : r} に入れて「読む」を押してください。` })),
    pose: (t, id) => { t.range = id; },
  },
  lamp: {
    title: 'ランプ', Probe: LampProbe, parked: true,
    steps: LAMP_STEPS.map((s, i) => ({ ...s, skip: !s.id.startsWith('off'), ask: `${i ? '' : 'P に入れ、パーキングブレーキをかけてください。'}${s.ask}「読む」を押してください。終わるまでそのままにします。` })),
    pose: (t, id) => { t.range = id && 'P'; t.lamp = id; },
  },
};
let probeReport = '', micReport = '';
let probing = null; // { probe, step, of, reading }
function probeAsk() {
  const { steps } = probing.kind;
  const step = steps[probing.step];
  $('probe-text').textContent = `${probing.step + 1}/${steps.length}　${step.ask}`;
  $('probe-read').disabled = $('probe-skip').disabled = false;
  $('probe-skip').hidden = !step.skip;
}
async function startProbe(kind) {
  const current = obd;
  busy = true;
  buttons();
  status('busy', `${kind.title}を調べています`);
  poller.stop();
  await loop;
  if (!wanted || obd !== current) return;
  const stopped = async () => {
    if (!wanted || obd !== current) throw new Error('接続が切れました');
    const speed = (await current.read([0x0d])).get(0x0d);
    if (speed?.[0] !== 0) return false;
    if (kind.parked && current.supported.has(RANGE) && (await current.readRange() ?? await current.readRange()) !== 0) throw new Error('P に入っていることを確認できないため、中止しました');
    return true;
  };
  probing = { kind, probe: new kind.Probe((ecu, did) => current.readDid(ecu, did), stopped), step: 0, of: current };
  $('probe-panel').hidden = false;
  $('probe-result').hidden = $('probe-shot').hidden = true;
  $('probe-read').hidden = false;
  $('probe-close').textContent = '中止';
  probeAsk();
}
async function probeStep() {
  const p = probing;
  const step = p.kind.steps[p.step];
  $('probe-read').disabled = $('probe-skip').disabled = true;
  if (isDemo) p.kind.pose(transport, step.id);
  try {
    await p.probe.read(step.id, (text) => { if (probing === p) $('probe-text').textContent = `${step.name}　${text}`; });
  } catch (e) {
    if (probing === p) endProbe(e.message);
    return;
  }
  if (probing !== p) return;
  probeNext();
}
function probeNext() {
  if (++probing.step < probing.kind.steps.length) probeAsk();
  else endProbe('調べ終わりました。P に入っていることを確認してください。読んだ値は、上の「結果をファイルに保存」ですべて保存できます。');
}
function endProbe(text) {
  const p = probing;
  probing = null;
  if (p.probe.samples.length) {
    probeReport = `\n--- ${p.kind.title}調査 ---\n${p.probe.report(true)}`;
    $('probe-result').textContent = p.probe.report();
  }
  $('probe-text').textContent = text;
  $('probe-result').hidden = $('probe-shot').hidden = !p.probe.samples.length;
  $('probe-read').hidden = $('probe-skip').hidden = true;
  $('probe-close').textContent = '閉じる';
  if (isDemo && transport) p.kind.pose(transport, null);
  if (!wanted || obd !== p.of) return;
  busy = false;
  poll();
  buttons();
}

// ---- 画面の撮影 ----
let shotFile = null;
async function shoot(target) {
  const main = target ?? [...document.querySelectorAll('main')].find((m) => m.getClientRects().length);
  try {
    const { blob, src } = await capture(main, `ZR-V Meter  ${new Date().toLocaleString('ja-JP')}${isDemo ? '（デモ）' : ''}`);
    shotFile = new File([blob], `zrv-meter_${stamp()}.png`, { type: 'image/png' });
    $('shot-image').src = src;
    $('shot-text').textContent = '画像を長押しすると、写真に保存できます。';
    $('shot-link').hidden = true;
    $('shot-panel').hidden = false;
  } catch (e) {
    $('message').textContent = `撮影できませんでした（${e?.message ?? e}）`;
  }
}

function save() {
  shareFile(new File(['\uFEFF', resultText()], `zrv-meter_${stamp()}.txt`, { type: 'text/plain' }),
    { panel: $('save-panel'), text: $('save-text'), link: $('save-link') }, '「別の方法で保存」か「結果をコピー」を使ってください。');
}

// ---- 位置（走行の記録と地図で共用。どちらも使わないときは止める） ----
const GEO = { enableHighAccuracy: true, maximumAge: 0, timeout: 30000 };
let watchId = null, demoGps = null, demoFixAt = 0, gpsProblem = '';
const gpsError = (e) => {
  if (e.code !== 1) return; // 一時的に測れないだけなら、待てば戻る
  gpsProblem = 'GPSなし';
  $('message').textContent = `位置情報が許可されていないため、${recOn ? '地図なしで記録します' : '地図を表示できません'}。iPhoneの設定で、このブラウザの位置情報を許可してください。`;
};
function onFix(coords, now, age) {
  gpsProblem = '';
  recorder.place(coords, now);
  follower.fix(coords, now, age);
}
function locate() {
  const now = Date.now();
  const need = !!poller && wanted && (!!recorder.trip || mapShown());
  if (!need) {
    if (watchId != null) navigator.geolocation.clearWatch(watchId);
    if (watchId != null || demoGps) follower.reset();
    watchId = demoGps = null;
    return;
  }
  if (isDemo) {
    demoGps ??= new DemoGps();
    const p = now - demoFixAt >= 1000 && demoGps.at(now - transport.start);
    if (p) { demoFixAt = now; onFix(p, now, 0); }
  } else if (watchId == null) {
    gpsProblem = '';
    if (navigator.geolocation) watchId = navigator.geolocation.watchPosition((p) => onFix(p.coords, Date.now(), Date.now() - p.timestamp), gpsError, GEO);
    else gpsProblem = 'GPSなし';
  }
}

// ---- 地図（横画面の中央下） ----
const follower = new Follower();
const signals = new Signals(), lanes = new Lanes();
const liveMap = new LiveMap($('live-map'), (place) => {
  if (!dest.open(place)) $('message').textContent = '目的地は、停車中だけ設定できます。';
}, signals);
const showTowers = () => { $('towers').textContent = `建物の3D表示: ${liveMap.solid ? 'オン' : 'オフ'}`; $('towers').setAttribute('aria-pressed', liveMap.solid); };
$('towers').onclick = () => { liveMap.setSolid(!liveMap.solid); showTowers(); };
showTowers();
let hereNow = null;
// 話した言葉を検索の言葉に直す。stop: 録音を終える合図
const ears = {
  ready: () => !!geminiKey.get(),
  hear: async (stop, step) => {
    let r;
    voice.stop();
    voice.hushed = true; // 案内の声を拾わない
    try { r = await recordMic(10000, () => step('listen'), { stop, untilQuiet: true }); } catch (e) { throw new Error(micReason(e)); } finally { voice.hushed = false; }
    if (r.peak < QUIET) throw new Error('声が聞こえませんでした。もう一度話してください。');
    step('think');
    return understand(r.wav, geminiKey.get());
  },
};
const dest = new Destination($('dest-panel'), {
  here: () => hereNow,
  locked: () => !isDemo && poller?.get(0x0d) > 0, // 走行中は操作させない
  voice: ears,
  changed: (place) => { liveMap.dest = place; guide.set(place); },
});
const guide = new RouteGuide((points) => liveMap.setRoute(points, ROUTE_CREDIT));
liveMap.dest = dest.at;
guide.set(dest.at);
// ルートと音声検索の設定。キーは画面に出さず、診断結果にも入れない
$('route-tolls').checked = guide.avoidTolls;
$('route-tolls').onchange = (e) => guide.setAvoidTolls(e.target.checked);
keyForm('route', {
  get: () => guide.key, set: (key) => guide.setKey(key), empty: 'キーがないので、直線距離だけを表示します。',
  refuse: (key) => isGeminiKey(key) && 'これは Gemini のキーのようです。下の「音声検索の設定」に入れてください。どこにも送っていません。',
  check: async (key) => {
    // 自分の位置は送らず、東京駅から東京タワーまでで試す
    const r = await fetchRoute({ lat: 35.6812, lon: 139.7671 }, { lat: 35.6586, lon: 139.7454 }, key);
    return `使えます（試し: 東京駅→東京タワー ${(r.meters / 1000).toFixed(1)}km）。保存しました。`;
  },
});
keyForm('gemini', {
  get: () => geminiKey.get(), set: (key) => geminiKey.set(key), empty: 'キーを入れると、マイクのボタンで話して探せます。',
  refuse: (key) => !isGeminiKey(key) && 'Gemini のキーではないようです（AIza か AQ. で始まります）。どこにも送っていません。',
  check: async (key) => { await testGemini(key); return '使えます。保存しました。上のマイクのボタンで探せます。'; },
});
$('dest').onclick = () => { dest.open(); };
// 音声案内。地図の表示中に、次の曲がり角を話す
const voice = new Voice();
const muteButton = document.querySelector('.live-map-voice');
const showVoice = () => { $('voice-on').checked = voice.on; muteButton.setAttribute('aria-pressed', voice.on); };
const setVoice = (on) => { voice.set(on); showVoice(); voice.unlock(); };
$('voice-on').onchange = (e) => setVoice(e.target.checked);
muteButton.onclick = (e) => { e.stopPropagation(); setVoice(!voice.on); };
$('voice-test').onclick = () => {
  voice.stop();
  const ok = voice.speak('およそ300メートル先、左折です。');
  $('voice-state').textContent = ok ? '話しています。聞こえないときは、音量と消音モードを確かめてください。' : 'このブラウザでは音声を使えません。';
};
document.addEventListener('click', () => voice.unlock(), true);
document.addEventListener('visibilitychange', () => { if (document.hidden) voice.stop(); });
showVoice();
const mapAsk = new MapAsk(document.querySelector('.live-map-talk'), document.querySelector('.live-map-ask'), {
  voice: ears, here: () => hereNow, choose: (place) => dest.set(place), preview: (places, choose) => liveMap.overview(places, choose),
  setup: () => { if (dest.open()) dest.askKey(); else mapAsk.tell('停車してから、もう一度押してください。Gemini のキーの入れ方を案内します。'); },
  say: (text) => { if (voice.on) voice.speak(text); },
});
let mapPage = false, turnAt = 0;
// 縦画面・診断・別のページの表示中は、通信もGPSも止める
const mapOpen = () => $('live-map').matches('.wide:not(.behind)'); // 地図だけを全面に広げているか
const mapShown = () => mapPage && !document.hidden && $('cluster').getClientRects().length > 0;
function drawMap() {
  requestAnimationFrame(drawMap);
  const show = !!poller && wanted && mapShown();
  $('live-map').classList.toggle('on', show);
  $('cluster').classList.toggle('map-on', show);
  if (!show || !mapOpen()) mapAsk.close();
  if (!poller || (watchId == null && !demoGps && !gpsProblem)) return;
  const now = Date.now();
  if (now - turnAt >= 200) {
    turnAt = now;
    follower.turn(demoGps ? demoGps.turn(now - transport.start) : sensor.takeTurn('map'), now);
  }
  const kmh = poller.get(0x0d, now);
  const at = hereNow = follower.step(kmh, now);
  if (!show) return;
  signals.load(now);
  if (guide.route) lanes.load(now);
  const left = guide.update(at, now, !isDemo); // デモは同じ道を回り続けるので、引き直さない
  signals.name(guide.route);
  lanes.mark(guide.route);
  voice.update(guide.route, left?.next, kmh, now);
  drawRoad(at, kmh, left, now);
  liveMap.draw(at, kmh, gpsProblem && '位置情報を使えません', now, left ? { ...left, time: left.s == null ? '' : minutesText(left.s) } : null, guide.problem || (guide.busy ? 'ルートを計算中…' : ''));
}

// ---- 高速道路のこの先の施設（広げた地図の右側） ----
const highway = new Highway();
let roadAt = 0;
function drawRoad(at, kmh, left, now) {
  if (now - roadAt < 500) return;
  roadAt = now;
  if (!mapOpen()) return;
  highway.load();
  // デモは高速道路を走らないので、東名高速を走っていることにして見せる
  const next = isDemo ? highway.demo(demoGps?.gone ?? 0, kmh, now) : highway.update(at, kmh ?? (follower.gpsSpeed == null ? null : follower.gpsSpeed * 3.6), guide.route, left, now);
  liveMap.road.show(next);
}

// ---- 走行の記録 ----
const REC = 'zrv-record';
let recOn = false;
try { recOn = localStorage.getItem(REC) === 'on'; } catch { /* 毎回オフから始まる */ }
const recorder = new Recorder(new LogStore(), (e) => { $('message').textContent = `走行を記録できませんでした（${e?.message ?? '保存領域が使えません'}）`; });
function startRecording() {
  if (!recOn || !poller || recorder.trip) return;
  recorder.start({ supported: obd.supported, demo: isDemo });
}
function stopRecording() { recorder.stop(); }
function record(now) {
  const { trip } = recorder;
  if (trip) {
    recorder.turn(() => (demoGps ? demoGps.turn(now - transport.start) : sensor.takeTurn()), now);
    if (poller) recorder.tick(poller.values, readG(), now);
  }
}
function showRecord() {
  $('record').textContent = `走行を記録: ${recOn ? 'オン' : 'オフ'}`;
  $('record').setAttribute('aria-pressed', recOn);
}
$('record').onclick = () => {
  recOn = !recOn;
  try { localStorage.setItem(REC, recOn ? 'on' : 'off'); } catch { /* 今回だけ使う */ }
  showRecord();
  $('message').textContent = '';
  if (!recOn) { stopRecording(); return; }
  navigator.storage?.persist?.().catch(() => {});
  sensor.start(); // トンネルなどでの位置の推定に使う
  // 走り出してから聞かれないよう、位置情報の許可はここで済ませる
  if (navigator.geolocation) navigator.geolocation.getCurrentPosition(() => {}, gpsError, GEO);
  else $('message').textContent = 'このブラウザは位置情報に対応していないため、地図なしで記録します。';
  startRecording();
};
showRecord();
for (const type of ['pagehide', 'visibilitychange']) window.addEventListener(type, () => { if (document.hidden || type === 'pagehide') { recorder.flush(); if (poller) trip?.save(); } }, true);

async function copy() {
  const text = resultText();
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = 'コピーしました';
  } catch {
    $('log').value = text;
    $('log').focus();
    $('log').select();
    $('copy').textContent = '下の文字を選択してコピー';
  }
  setTimeout(() => { $('copy').textContent = '結果をコピー'; }, 3000);
}

function show(diag) {
  $('diag').hidden = !diag;
  $('meter').hidden = diag;
  $('cluster').hidden = diag;
  $('tab-diag').setAttribute('aria-pressed', diag);
  $('tab-meter').setAttribute('aria-pressed', !diag);
  if (diag) showLog();
  buttons();
}

$('tab-meter').onclick = () => show(false);
$('tab-diag').onclick = () => show(true);
$('scan').onclick = scan;
$('copy').onclick = copy;
$('save').onclick = save;
// ---- マイクを確かめる ----
let micTurn = 0;
const micSound = $('mic-sound');
function dropSound() { micSound.pause(); if (micSound.src) URL.revokeObjectURL(micSound.src); micSound.removeAttribute('src'); micSound.hidden = true; }
async function tryMic() {
  const turn = ++micTurn, say = (text) => { if (turn === micTurn) $('mic-text').textContent = text; };
  dropSound();
  $('mic-panel').hidden = false;
  $('mic').disabled = $('mic-again').disabled = true;
  say('マイクの許可を聞かれたら「許可」を押してください。');
  try {
    const r = await recordMic(4000, () => say('録音中です。4秒間、何か話してください。'));
    const heard = r.peak >= QUIET;
    micReport = `マイク: ${heard ? '使える' : '録音できたが無音'}（${r.type || '形式不明'} ${Math.round(r.size / 1024)}KB ${r.seconds.toFixed(1)}秒 最大音量${Math.round(r.peak * 100)}%）`;
    if (turn === micTurn) { micSound.src = URL.createObjectURL(r.wav); micSound.hidden = false; }
    say(`${heard ? 'マイクを使えます！ 下の再生ボタンで、声が聞こえるか確かめてください。' : '録音はできましたが、音が入っていません。もう一度、近くで話してみてください。'}\n${micReport}`);
  } catch (e) {
    micReport = `マイク: ${micReason(e)}（${e?.name ?? ''}）`;
    say(`${micReport}\niPhoneの「設定」でこのブラウザのマイクを確かめ、許可してからもう一度試してください。項目がなければ、このブラウザではマイクを使えません。`);
  }
  $('mic').disabled = $('mic-again').disabled = false;
}
$('mic').onclick = $('mic-again').onclick = tryMic;
$('mic-close').onclick = () => { micTurn++; dropSound(); $('mic-panel').hidden = true; };
$('probe').onclick = () => startProbe(PROBES.shift);
$('lamp-probe').onclick = () => startProbe(PROBES.lamp);
$('probe-read').onclick = probeStep;
$('probe-skip').onclick = probeNext;
$('probe-shot').onclick = () => shoot($('probe-panel'));
$('probe-close').onclick = () => { if (probing) endProbe('中止しました。'); else $('probe-panel').hidden = true; };
$('shot').onclick = () => shoot();
$('shot-share').onclick = () => {
  $('shot-link').hidden = false;
  shareFile(shotFile, { panel: $('shot-panel'), text: $('shot-text'), link: $('shot-link') }, '画像を長押しするか、「別の方法で保存」を使ってください。');
};
$('shot-close').onclick = () => { $('shot-panel').hidden = true; };
$('save-close').onclick = () => { $('save-panel').hidden = true; };
$('demo').onclick = () => connect(new DemoTransport(), true);
$('connect').onclick = () => {
  if (wanted) return disconnect();
  if (!BleTransport.available) {
    $('message').textContent = 'このブラウザはBluetoothに対応していません。iPhoneではBluefyで開いてください。';
    return;
  }
  connect(new BleTransport(log, config.extraServices), false);
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && wanted) keepAwake(); });

// ---- 右上のメニュー ----
function menu(open) {
  $('menu').hidden = $('menu-back').hidden = !open;
  $('menu-button').setAttribute('aria-expanded', open);
  document.body.classList.toggle('menu', open);
}
$('menu-button').onclick = () => menu($('menu').hidden);
$('menu-back').onclick = () => menu(false);
// 自車の画像。もう一度押すと元の絵に戻す
let carPhoto = null;
const setCarPhoto = (url) => { carPhoto = url; showPhoto(url); $('car-photo').textContent = url ? '自車を元の絵に戻す' : '自車の画像を選ぶ'; };
setCarPhoto(loadPhoto());
$('car-photo').onclick = () => { if (carPhoto) { savePhoto(null); setCarPhoto(null); } else $('car-photo-file').click(); };
$('car-photo-file').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = ''; // 同じ画像をもう一度選べるように
  if (!file) return;
  $('message').textContent = '画像から車を探しています…';
  await new Promise((done) => setTimeout(done, 50)); // 先に上の文字を出す
  try {
    const url = await cutCar(file);
    if (!url) { $('message').textContent = '車を見つけられませんでした。公式サイトのZR-Vを後ろ斜め上から見た画面を、車の全体が入るように撮った画像を選んでください。'; return; }
    setCarPhoto(url);
    $('message').textContent = savePhoto(url) ? '自車の画像を入れ替えました。横画面のメーターに出ます。画像はこの端末の中だけに保存しました。' : '自車の画像を入れ替えましたが、保存する場所が足りないため、ページを閉じると元に戻ります。';
  } catch { $('message').textContent = 'この画像は読み込めませんでした。'; }
};
// 選んだら閉じる。記録のオン・オフは、変わったことが見えるように開いたままにする
$('menu').addEventListener('click', (e) => { const item = e.target.closest('button, a'); if (item && !['record', 'towers'].includes(item.id)) menu(false); });
addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('menu').hidden) { menu(false); $('menu-button').focus(); } });

// お知らせはタップで消える。接続中はメーターを隠し続けないよう、しばらくすると消す
let messageTimer;
$('message').onclick = () => { $('message').textContent = ''; };
new MutationObserver(() => {
  clearTimeout(messageTimer);
  if ($('message').textContent) messageTimer = setTimeout(() => { if (wanted) $('message').textContent = ''; }, 8000);
}).observe($('message'), { childList: true });

build();
const sensor = new GSensor();
const weather = new Weather(), scenery = new Scenery($('scenery'));
// デモでは、時間帯と天気の見本を順に出す
const sample = () => (isDemo && poller ? demoSky(Date.now() - transport.start) : null);
let shownSample = null;
const demoWeather = () => { const { kind } = sample(); return shownSample?.kind === kind ? shownSample : (shownSample = { temp: 8, kind, credit: 'デモ用の天気' }); };
setInterval(() => {
  const w = weather.look(Date.now(), false);
  scenery.update(sample() ?? { ...sunNow(Date.now(), w), kind: w?.kind ?? null });
}, 500);
const readG = () => (isDemo && poller ? demoG(Date.now() - transport.start) : sensor.value);
updates.push(...buildCluster($('cluster-svg'), {
  read: readG,
  state: () => sensor.state,
  start: () => sensor.start(),
  calibrate: async (say) => {
    if (isDemo && poller) return 'デモでは不可';
    const moving = () => poller?.get(0x0d) > 0;
    if (moving()) return '停車中のみ';
    say('調整中…');
    const bias = await sensor.calibrate();
    if (!bias || moving()) return '動いたため中止';
    sensor.setBias(bias);
    return '調整しました';
  },
// 車のアイコンのランプ。デモは左右のウインカーも動く
}, () => (isDemo && poller ? demoLamps(Date.now() - transport.start) : lampsFrom((pid) => poller?.get(pid) ?? null)),
// 空気圧センサーの受信は未対応なので、今はデモのときだけ値が出る
() => (isDemo && poller ? demoTires(Date.now() - transport.start) : null), {
  box: $('live-map'),
  skip: (e) => liveMap.onMap(e),
  // 円のデザインを表示している間だけ呼ばれる。接続中に限って尋ね、デモでは見本を出す（何も送らない）
  weather: () => (isDemo && poller ? demoWeather() : weather.look(Date.now(), !!poller && wanted && !document.hidden && $('cluster').getClientRects().length > 0)),
  scene: (level) => scenery.show(level),
  change: (on, tapped) => {
    mapPage = on;
    if (on && tapped && !isDemo) sensor.start(); // トンネルなどでの位置の推定に使う。許可はタップの中でしか求められない
  },
}));
requestAnimationFrame(drawMap);
setInterval(draw, 100);
// 準備ができるまでのタップが無視されないよう、ここで初めて押せるようにする
for (const id of ['connect', 'demo']) $(id).disabled = false;
if (new URLSearchParams(location.search).has('demo')) $('demo').click();
