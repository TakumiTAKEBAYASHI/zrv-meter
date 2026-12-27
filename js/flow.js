// エネルギーの流れ（電池・エンジン・車輪のあいだ）を、読めている値から求める
const ON = 1.5, OFF = 0.7; // kW。境目で行ったり来たりしないよう、始まりと終わりを分ける
const STRONG = 60, STRONG_OFF = 50; // エンジンと電池の合計（kW）がこれ以上なら、強い加速
const REGEN = 4, REGEN_OFF = 2; // 線を緑にする回生の強さ（kW）
export const NO_FLOW = { battery: null, engine: false, wheels: null, label: '', mood: '' };

// v: { speed km/h, rpm, engine kW（推定）, battery kW（正=駆動、負=充電） }。読めていなければ null
// before: 1つ前の結果
export function flowOf({ speed, rpm, engine, battery }, before = NO_FLOW) {
  if (speed == null || battery == null) return NO_FLOW;
  const over = (value, was, on = ON, off = OFF) => value > (was ? off : on);
  const running = rpm > 0, made = running ? engine ?? 0 : 0;
  const net = made + battery; // 車輪に届く分。変換の損は含まない
  const moving = speed > 0;
  const out = over(battery, before.battery === 'out'), into = over(-battery, before.battery === 'in');
  const burn = running && over(made, before.engine);
  const wheels = !moving ? null : over(net, before.wheels === 'drive') ? 'drive' : over(-net, before.wheels === 'regen') ? 'regen' : null;
  const flow = { battery: out ? 'out' : into ? 'in' : null, engine: burn, wheels };
  const label = !moving ? (burn && into ? '停車中に充電' : '停車中')
    : wheels === 'regen' ? '回生中'
      : wheels !== 'drive' ? '惰性走行'
        : !running ? 'EV走行'
          : burn && into ? '走りながら充電'
            : burn && out ? 'エンジン＋電池' : burn ? 'エンジン走行' : '電池で走行';
  const mood = !moving ? ''
    : wheels === 'regen' && over(-net, before.mood === 'regen', REGEN, REGEN_OFF) ? 'regen'
      : over(net, before.mood === 'strong', STRONG, STRONG_OFF) ? 'strong'
        : !running ? 'ev' : '';
  return { ...flow, label, mood };
}

// 色がちらつかないよう、新しい状態が HOLD ミリ秒続いてから切り替える
const HOLD = 400;
export class Steady {
  constructor(value) { this.value = this.next = value; this.since = 0; }
  put(value, now) {
    if (value !== this.next) { this.next = value; this.since = now; }
    if (this.next !== this.value && now - this.since >= HOLD) this.value = this.next;
    return this.value;
  }
}
