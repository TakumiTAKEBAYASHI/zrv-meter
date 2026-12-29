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

// ms の間録音する。started: 録音が始まったとき。{ wav, peak, seconds, type, size } を返す
export async function record(ms, started, devices = navigator.mediaDevices) {
  const stream = await openMic(devices);
  let blob;
  try {
    const type = TYPES.find((t) => MediaRecorder.isTypeSupported?.(t));
    const recorder = new MediaRecorder(stream, type ? { mimeType: type } : {}), parts = [];
    const done = new Promise((ok, no) => { recorder.onstop = ok; recorder.onerror = (e) => no(e.error ?? e); });
    recorder.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
    recorder.start();
    started();
    setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, ms);
    await done;
    blob = new Blob(parts, { type: recorder.mimeType || type || '' });
  } finally { stream.getTracks().forEach((t) => t.stop()); }
  if (!blob.size) throw new Error('録音が空です');
  const rate = 16000, sound = await new OfflineAudioContext(1, 1, rate).decodeAudioData(await blob.arrayBuffer()); // 16kHzに直して読む
  const samples = sound.getChannelData(0), peak = samples.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return { wav: new Blob([toWav(samples, rate)], { type: 'audio/wav' }), peak, seconds: sound.duration, type: blob.type, size: blob.size };
}
