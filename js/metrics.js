// 画面に出せる項目。v(pid) は新しい値、なければ null を返す。
import { config } from './config.js';
import { BRAKE, LIGHT, ODO, RANGE, RANGE_NAMES, REACH, TRIP } from './pids.js';
import { fuelPids } from './trip.js';

const LHV_KJ_PER_G = 43.5; // ガソリンの発熱量
const FUEL_G_PER_L = 745;
const AFR = 14.7;
const LAMBDA = 0x34;

// 使える情報のうち、最も確かな方法でエンジン出力を求める
export const ENGINE_POWER_METHODS = [
  { id: 'トルク', pids: [0x62, 0x63, 0x0c], kw: (v) => ((v(0x62) / 100) * v(0x63) * v(0x0c)) / 9549 },
  { id: '燃料流量', pids: [0x5e, 0x0c], kw: (v, e) => ((v(0x5e) * FUEL_G_PER_L) / 3600) * LHV_KJ_PER_G * e.efficiency },
  { id: '空気量', pids: [0x66, 0x0c], kw: (v, e) => (v(0x66) / AFR) * LHV_KJ_PER_G * e.efficiency },
  { id: '空気量', pids: [0x10, 0x0c], kw: (v, e) => (v(0x10) / AFR) * LHV_KJ_PER_G * e.efficiency },
  {
    id: '負荷', pids: [0x43, 0x0c],
    kw: (v, e) => ((((v(0x43) / 100) * 1.184 * e.displacementL * v(0x0c)) / 120) / AFR) * LHV_KJ_PER_G * e.efficiency,
  },
];

export function enginePowerMethod(supported) {
  return ENGINE_POWER_METHODS.find((m) => m.pids.every((p) => supported.has(p))) ?? null;
}

function enginePower(v, supported) {
  const m = enginePowerMethod(supported);
  if (!m || m.pids.some((p) => v(p) == null)) return null;
  if (v(0x0c) === 0) return 0;
  if (m.id !== 'トルク' && v(LAMBDA) > 1.3) return 0; // 燃料カット中
  return Math.max(0, m.kw(v, config.engine));
}

function batteryPower(v) {
  const h = v(0x9a);
  return h?.volts == null || h?.amps == null ? null : (h.volts * h.amps) / 1000;
}

const enginePids = (s) => {
  const m = enginePowerMethod(s);
  if (!m) return [];
  return m.id !== 'トルク' && s.has(LAMBDA) ? [...m.pids, LAMBDA] : m.pids;
};
const single = (pid, label, unit, digits = 0) => ({ label, unit, digits, pids: () => [pid], value: (v) => v(pid) });

const trip = (key, label, unit, digits) => ({
  label, unit, digits,
  pids: (s) => (key === 'ev' ? [0x0c, 0x0d] : fuelPids(s).length ? [0x0c, 0x0d, ...fuelPids(s)] : []),
  value: (v, s) => (key !== 'ev' && !fuelPids(s).length ? null : v(TRIP)?.[key] ?? null),
});

export const METRICS = {
  speed: single(0x0d, '速度', 'km/h'),
  rpm: single(0x0c, 'エンジン回転数', 'rpm'),
  enginePower: { label: 'エンジン出力', unit: 'power', digits: 0, pids: enginePids, value: enginePower },
  // HVバッテリーの出し入れ。正=駆動（EV走行時の馬力）、負=回生・充電
  hybridPower: { label: 'ハイブリッド出力', unit: 'power', digits: 0, pids: () => [0x9a], value: batteryPower },
  // エンジンとバッテリーの単純合計（変換ロスは含まない目安）
  totalPower: {
    label: '合計出力', unit: 'power', digits: 0,
    pids: (s) => [...enginePids(s), 0x9a],
    value: (v, s) => {
      const e = enginePower(v, s);
      const b = batteryPower(v);
      return e == null || b == null ? null : e + b;
    },
  },
  shiftRange: single(RANGE, 'シフトレンジ', ''), // 0〜3 = P R N D（pids.js の RANGE_NAMES）
  odometer: single(ODO, '総走行距離', 'km'),
  reach: single(REACH, '航続可能距離', 'km'),
  // 今回の走行の値。エンジンだけの燃費は、エンジンが動いている間に走った距離 ÷ 使った燃料
  systemEconomy: trip('system', 'システム燃費', 'km/L', 1),
  engineEconomy: trip('engine', 'エンジン燃費', 'km/L', 1),
  evShare: trip('ev', 'EV比率', '%', 0),
  soc: single(0x5b, 'HVバッテリー', '%'),
  coolant: single(0x05, '水温', '°C'),
  hvVoltage: { label: 'HV電圧', unit: 'V', digits: 0, pids: () => [0x9a], value: (v) => v(0x9a)?.volts ?? null },
  hvCurrent: { label: 'HV電流', unit: 'A', digits: 0, pids: () => [0x9a], value: (v) => v(0x9a)?.amps ?? null },
  fuelLevel: single(0x2f, '燃料残量', '%'),
  fuelRate: single(0x5e, '燃料流量', 'L/h', 1),
  oilTemp: single(0x5c, '油温', '°C'),
  intakeTemp: single(0x0f, '吸気温', '°C'),
  intakePressure: single(0x0b, '吸気圧', 'kPa'),
  outsideTemp: single(0x46, '外気温', '°C'),
  accel: single(0x49, 'アクセル', '%'),
  throttle: single(0x11, 'スロットル', '%'),
  load: single(0x04, 'エンジン負荷', '%'),
  aux12v: single(0x42, '12V系電圧', 'V', 1),
};

// 車のアイコンに出すランプ。v: 番号 → 値。ウインカーは読み取り方が見つかっていない
export const lampsFrom = (v) => ({ brake: v(BRAKE) === 1, tail: v(LIGHT) === 1, head: v(LIGHT) === 1, back: RANGE_NAMES[v(RANGE)] === 'R' });

// 表示する単位での値（出力は kW から PS に直す）
export const shown = (metric, value) => (value != null && metric.unit === 'power' && config.powerUnit === 'PS' ? value * 1.35962 : value);

export function toDisplay(metric, value) {
  const isPower = metric.unit === 'power';
  return {
    text: value == null ? '--' : String(shown(metric, value).toFixed(metric.digits)).replace(/^-0$/, '0'),
    unit: isPower ? config.powerUnit : metric.unit,
  };
}
