import { config } from './config.js';
import { METRICS, enginePowerMethod, toDisplay } from './metrics.js';
import { PIDS, formatPid, hex2 } from './pids.js';
import { ElmSession, Obd } from './elm.js';
import { BleTransport } from './ble.js';
import { DemoTransport, demoG, demoLamps } from './demo.js';
import { LampProbe, STEPS, findChanges, report } from './lamps.js';
import { GSensor } from './gforce.js';
import { Poller } from './poller.js';
import { buildCluster } from './cluster.js';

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
      box.append(value, el('br'), unit);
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
  const method = obd && enginePowerMethod(obd.supported);
  const info = { estimated: !!method && method.id !== 'トルク' };
  for (const u of updates) {
    const raw = obd ? METRICS[u.id].value(v, obd.supported) : null;
    u.draw(toDisplay(METRICS[u.id], raw), raw, info);
  }
  // 新しい速度が届くたびに、Gメーターの向きの学習に使う
  const speed = isDemo ? null : poller?.values.get(0x0d);
  if (speed && speed.at !== speedAt) { speedAt = speed.at; sensor.speed(speed.at, speed.value); }
  if (!$('diag').hidden) $('g-info').textContent = sensor.info();
  if (poller?.running && !busy) {
    if (poller.misses >= 5) status('error', '車両の応答なし');
    else status('live', `${isDemo ? 'デモ' : '接続中'}・毎秒${poller.rate.toFixed(1)}回`);
  }
}

// ---- 接続 ----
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
  $('actions').classList.toggle('quiet', wanted && $('diag').hidden && !busy); // 走行中は画面を広く使う
  $('scan').disabled = !poller || busy;
  $('lamp').disabled = !poller || busy || isDemo;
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
      try { await t.use(c); await session.command('ATZ', 5000); ok = true; break; } catch (e) { log(`候補を変更: ${e.message}`); }
    }
    if (!ok) throw new Error('ユニットがコマンドに応答しません。診断ログを確認してください');
  }
  check();
  status('busy', '車両を確認中…');
  const next = new Obd(session);
  await next.init();
  const pids = [...new Set(updates.flatMap((u) => METRICS[u.id].pids(next.supported)))];
  await next.optimize(pids);
  check();
  obd = next;
  poller = new Poller(obd, pids);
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
  wanted = false;
  busy = false;
  poller?.stop();
  transport?.close();
  poller = null;
  transport = null;
  obd = null;
  wakeLock?.release().catch(() => {});
  wakeLock = null;
  status('idle', '未接続');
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
  for (const pid of [...current.supported].sort((a, b) => a - b)) {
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

// ランプ信号の調査。案内に沿って操作してもらい、変化した信号を探す
let lampResult = '';
let lampTap = null;
const lampWait = () => new Promise((resolve, reject) => { lampTap = { resolve, reject }; });
function lampSay(text, next = '') {
  $('lamp-panel').hidden = false;
  $('lamp-text').textContent = text;
  $('lamp-next').hidden = !next;
  $('lamp-next').textContent = next;
}
async function probeLamps() {
  const t = transport;
  const current = obd;
  if (poller.get(0x0d) !== 0) { lampSay('停車中（0km/h）だけ使えます。止まってから、もう一度押してください。'); $('lamp-stop').hidden = true; return; }
  $('lamp-stop').hidden = false;
  busy = true;
  buttons();
  poller.stop();
  await loop;
  status('busy', 'ランプ信号を調査中…');
  let message;
  const alive = () => { if (!wanted || transport !== t) throw new Error('接続が切れました'); };
  try {
    lampSay('信号が流れているか確認しています…（約5秒）');
    const probe = new LampProbe(current.elm);
    const flowing = await probe.open();
    alive();
    if (!flowing) {
      lampResult = report(probe.seen, [], probe.notes);
      message = 'この端子には、ランプの信号は流れていませんでした。「結果をファイルに保存」か「結果をコピー」で送ってください。';
    } else {
      const records = {};
      for (const [i, step] of STEPS.entries()) {
        lampSay(`${i + 1}/${STEPS.length} ${step.name}\n${step.ask}。\n準備ができたら「記録する」を押してください。`, '記録する');
        await lampWait();
        alive();
        lampSay(`${i + 1}/${STEPS.length} ${step.name}\n記録中です。そのまま約6秒お待ちください…`);
        records[step.id] = await probe.record();
        alive();
      }
      const changes = findChanges(records);
      lampResult = report(probe.seen, changes, probe.notes);
      const hit = STEPS.filter((s) => changes.some((c) => c.step === s.id && c.only)).map((s) => s.name);
      message = `${hit.length ? `手がかりが見つかりました: ${hit.join('、')}` : '操作に合わせて変わる信号は見つかりませんでした'}。\n「結果をファイルに保存」か「結果をコピー」で送ってください。`;
    }
  } catch (e) {
    message = e.message;
    lampResult ||= `--- ランプ信号の調査 ---\n中断: ${e.message}`;
  }
  lampTap = null;
  lampSay(message);
  $('lamp-stop').hidden = true;
  if (!wanted || transport !== t) return;
  // 設定を元に戻して、メーターの読み取りを再開する
  try {
    await startSession(t);
    busy = false;
    poll();
    buttons();
  } catch (e) { if (wanted && transport === t) recover(e); }
}
$('lamp').onclick = probeLamps;
$('lamp-next').onclick = () => lampTap?.resolve();
$('lamp-stop').onclick = () => {
  if (lampTap) lampTap.reject(new Error('中止しました'));
  else lampSay('記録が終わり次第、中止します…');
};

const stamp = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
};
const resultText = () => [
  `ZR-V Meter 診断結果 ${stamp()}${isDemo ? '（デモ）' : ''}`,
  poller ? `更新: 毎秒${poller.rate.toFixed(1)}回` : '',
  $('info').textContent, sensor.info(), ...scanResult, '', lampResult, '', logText(),
].join('\n');

// 共有画面を開き、「ファイルに保存」やOneDriveを選べるようにする。
// 共有を呼んでも何も起きないブラウザがあるので、別の方法も必ず一緒に出す
let saveUrl = '';
function save() {
  const name = `zrv-meter_${stamp()}.txt`;
  const file = new File(['\uFEFF', resultText()], name, { type: 'text/plain' });
  URL.revokeObjectURL(saveUrl);
  saveUrl = URL.createObjectURL(file);
  $('save-link').href = saveUrl;
  $('save-link').download = name;
  $('save-panel').hidden = false;
  const other = '「別の方法で保存」か「結果をコピー」を使ってください。';
  let able = false;
  try { able = navigator.canShare?.({ files: [file] }) ?? false; } catch { /* 非対応 */ }
  if (!able) {
    $('save-text').textContent = `このブラウザは共有画面に対応していません。\n${other}`;
    return;
  }
  $('save-text').textContent = `共有画面を開いています…\n出てこない場合は、${other}`;
  navigator.share({ files: [file] }).then(
    () => { $('save-text').textContent = '共有画面での操作が終わりました。'; },
    (e) => {
      if (e.name === 'AbortError') $('save-panel').hidden = true; // 共有画面を閉じただけ
      else $('save-text').textContent = `共有画面を開けませんでした（${e.name}）。\n${other}`;
    },
  );
}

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

// 横画面の走行中はボタン類を隠し、タップで数秒だけ出す
let menuTimer;
$('cluster').onclick = () => {
  clearTimeout(menuTimer);
  const open = document.body.classList.toggle('menu');
  if (open) menuTimer = setTimeout(() => document.body.classList.remove('menu'), 5000);
};

build();
const sensor = new GSensor();
updates.push(...buildCluster($('cluster-svg'), {
  read: () => (isDemo && poller ? demoG(Date.now() - transport.start) : sensor.value),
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
// 実車のランプ信号はまだ読めるか分からないので、デモのときだけ点灯させる
}, () => (isDemo && poller ? demoLamps(Date.now() - transport.start) : {})));
setInterval(draw, 100);
// 準備ができるまでのタップが無視されないよう、ここで初めて押せるようにする
for (const id of ['connect', 'demo']) $(id).disabled = false;
if (new URLSearchParams(location.search).has('demo')) $('demo').click();
