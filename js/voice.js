// 曲がり角の音声案内。端末の読み上げ（Web Speech API）を使い、音声のための通信はしない
const STORE = 'zrv-voice';
const SAY = {
  左折: '左折です', 右折: '右折です', 左後方へ: '左後ろへ曲がります', 右後方へ: '右後ろへ曲がります', 斜め左へ: '斜め左方向です', 斜め右へ: '斜め右方向です',
  Uターン: 'ユーターンです', 目的地: '目的地です', 左側へ: '左側の道に進みます', 右側へ: '右側の道に進みます',
};
const phrase = (text) => SAY[text] ?? `${text.replace(' ', '、')}です`;
const where = (t) => (t.cross ? `${t.cross}を` : ''); // 交差点の名前
const far = (m) => (m >= 950 ? `およそ${Math.round(m / 1000)}キロ先` : `およそ${Math.max(1, Math.round(m / 100)) * 100}メートル先`);

// 話すきっかけ。速いときは早めに2回、遅いときは1回予告し、直前にもう一度話す
export function stageFor(m, kmh) {
  const v = kmh ?? 0;
  if (m <= Math.max(60, (v / 3.6) * 7)) return 'near';
  for (const at of v >= 70 ? [500, 1000] : [300]) if (m <= at) return m > at * 0.7 ? at : null; // 近づきすぎていたら、直前だけにする
  return null;
}
export function sentence(next, stage) {
  if (stage !== 'near') return `${far(next.m)}、${where(next)}${phrase(next.text)}。${next.name ? `${next.name}に入ります。` : ''}`;
  return `まもなく、${where(next)}${phrase(next.text)}。${next.then ? `その先、${phrase(next.then)}。` : ''}`;
}

export class Voice {
  constructor(synth = globalThis.speechSynthesis, make = (t) => new SpeechSynthesisUtterance(t)) {
    Object.assign(this, { synth, make, on: true, said: new Set(), route: null, busyUntil: 0 });
    try { this.on = localStorage.getItem(STORE) !== 'off'; } catch { /* 毎回オンから始まる */ }
  }

  set(on) {
    this.on = on;
    try { localStorage.setItem(STORE, on ? 'on' : 'off'); } catch { /* 今回だけ使う */ }
    if (!on) this.stop();
  }

  stop() { this.busyUntil = 0; this.synth?.cancel(); }

  // iPhone では、画面に触れたときに一度話させておかないと、あとから声を出せない
  unlock() {
    if (!this.on || !this.synth || this.unlocked) return;
    this.unlocked = true;
    const u = this.make(' ');
    u.volume = 0;
    this.synth.speak(u);
  }

  speak(text, now = Date.now()) {
    if (!this.synth) return false;
    const u = this.make(text);
    u.lang = 'ja-JP';
    const voice = this.synth.getVoices?.().find((v) => v.lang?.replace('_', '-') === 'ja-JP');
    if (voice) u.voice = voice;
    u.onend = u.onerror = () => { if (this.last === u) this.busyUntil = 0; };
    this.last = u; // 話し終える前に片付けられると、終わりが分からなくなる
    this.busyUntil = now + 8000;
    this.synth.speak(u);
    return true;
  }

  // route: 今の道（引き直すと別のものになる）、next: 次の曲がり角
  update(route, next, kmh, now = Date.now()) {
    if (route !== this.route) {
      const text = !route ? '' : this.route ? 'ルートを引き直しました。' : 'ルート案内を始めます。';
      if (!route && this.route) this.stop();
      this.route = route;
      this.said.clear();
      if (text && this.on) this.speak(text, now);
    }
    if (!this.on || !next || this.hushed) return; // 録音中は話さない。終わってから話す
    const stage = stageFor(next.m, kmh), key = `${next.at} ${stage}`;
    if (!stage || this.said.has(key) || this.said.has(`${next.at} near`)) return;
    if (stage !== 'near' && now < this.busyUntil) return; // 予告は、前の話が終わってから
    this.said.add(key);
    this.speak(sentence(next, stage), now);
  }
}
