// マイクの録音。音声はこの端末の中だけで扱い、外へは送らない
const TYPES = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'];
const WAIT_MS = 30000; // 許可を尋ねたまま返事が来ないとき、あきらめるまでの時間
export const QUIET = 0.01; // 最大の音量がこれより小さければ、音が入っていないとみなす

const REASON = {
  NotAllowedError: 'マイクが許可されていません', SecurityError: 'マイクが許可されていません', NotFoundError: 'マイクが見つかりません',
  NotReadableError: 'マイクを使えません（ほかのアプリや通話が使用中かもしれません）', TimeoutError: 'マイクの許可の返事がありません', NotSupportedError: 'このブラウザは録音に対応していません',
};
export const micReason = (e) => REASON[e?.name] ?? `録音できません（${e?.message || e?.name || e}）`;
const fail = (name) => Object.assign(new Error(name), { name });

// 16kHz・モノラルのWAVにする。samples: -1〜1
export function toWav(samples, rate) {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const text = (at, s) => [...s].forEach((c, i) => data.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); data.setUint32(4, 36 + samples.length * 2, true); text(8, 'WAVEfmt ');
  data.setUint32(16, 16, true); data.setUint16(20, 1, true); data.setUint16(22, 1, true);
  data.setUint32(24, rate, true); data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true); data.setUint16(34, 16, true);
  text(36, 'data'); data.setUint32(40, samples.length * 2, true);
  samples.forEach((v, i) => data.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 32767, true));
  return data.buffer;
}

async function openMic(devices) {
  if (!devices?.getUserMedia || !globalThis.MediaRecorder) throw fail('NotSupportedError');
  let late = false, timer;
  const ask = devices.getUserMedia({ audio: true });
  ask.then((s) => { if (late) s.getTracks().forEach((t) => t.stop()); }, () => {}); // あきらめた後に許可されても、つけたままにしない
  try {
    return await Promise.race([ask, new Promise((_, no) => { timer = setTimeout(() => { late = true; no(fail('TimeoutError')); }, WAIT_MS); })]);
  } finally { clearTimeout(timer); }
}

// 話し終わりを聞き分ける。まわりの音より大きい声のあと、静かになったら終わり
export class Ear {
  constructor() { this.floor = Infinity; this.loud = 0; this.spokeAt = null; }

  // level: 音の大きさ（0〜1）。話し終わったら true
  put(level, now) {
    this.floor = Math.min(level, this.floor * 1.01); // 静かなときの大きさ
    if (level > Math.max(0.012, this.floor * 3)) { if (++this.loud >= 3) this.spokeAt = now; } else this.loud = 0;
    return this.spokeAt != null && now - this.spokeAt > 1300;
  }
}
function listen(stream, quiet) {
  try {
    const sound = new AudioContext(), meter = sound.createAnalyser(), data = new Float32Array(meter.fftSize), ear = new Ear();
    sound.createMediaStreamSource(stream).connect(meter);
    sound.resume?.().catch(() => {});
    const timer = setInterval(() => {
      meter.getFloatTimeDomainData(data);
      if (ear.put(Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length), performance.now())) quiet();
    }, 80);
    return () => { clearInterval(timer); sound.close().catch(() => {}); };
  } catch { return () => {}; } // 聞き分けられなければ、時間かボタンで終える
}

// ms の間録音する。started: 録音が始まったとき、stop: 途中で終える合図（AbortSignal）、untilQuiet: 話し終わったら終える。{ wav, peak, seconds, type, size } を返す
export async function record(ms, started, { devices = globalThis.navigator?.mediaDevices, stop, untilQuiet } = {}) {
  const stream = await openMic(devices);
  let blob, deaf = () => {};
  try {
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported?.(t));
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : {}), parts = [];
    const done = new Promise((ok, no) => { recorder.onstop = ok; recorder.onerror = (e) => no(e.error ?? e); });
    recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    recorder.start();
    started();
    const end = () => { if (recorder.state !== 'inactive') recorder.stop(); };
    setTimeout(end, ms);
    if (untilQuiet) deaf = listen(stream, end);
    if (stop?.aborted) end();
    stop?.addEventListener('abort', end);
    await done;
    blob = new Blob(parts, { type: recorder.mimeType || type || '' });
  } finally { deaf(); stream.getTracks().forEach((t) => t.stop()); }
  if (!blob.size) throw new Error('録音が空です');
  const rate = 16000, sound = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await blob.arrayBuffer()); // 16kHzに直して読む
  const samples = sound.getChannelData(0), peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return { wav: new Blob([toWav(samples, rate)], { type: 'audio/wav' }), peak, seconds: sound.duration, type: blob.type, size: blob.size };
}
