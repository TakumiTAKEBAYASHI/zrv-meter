// 標準OBD2（SAE J1979 Mode 01）の項目定義。len は応答データのバイト数。
const pct = (b) => (b[0] * 100) / 255;
const temp = (b) => b[0] - 40;
const u16 = (b, i = 0) => b[i] * 256 + b[i + 1];
const s16 = (b, i) => (u16(b, i) << 16) >> 16;

export const PIDS = {
  0x04: { name: 'エンジン負荷（計算値）', unit: '%', len: 1, decode: pct },
  0x05: { name: '冷却水温', unit: '°C', len: 1, decode: temp },
  0x0b: { name: '吸気圧', unit: 'kPa', len: 1, decode: (b) => b[0] },
  0x0c: { name: 'エンジン回転数', unit: 'rpm', len: 2, decode: (b) => u16(b) / 4 },
  0x0d: { name: '車速', unit: 'km/h', len: 1, decode: (b) => b[0] },
  0x0f: { name: '吸気温', unit: '°C', len: 1, decode: temp },
  0x10: { name: '吸入空気量', unit: 'g/s', len: 2, decode: (b) => u16(b) / 100 },
  0x11: { name: 'スロットル開度', unit: '%', len: 1, decode: pct },
  0x1f: { name: '始動後の経過時間', unit: '秒', len: 2, decode: (b) => u16(b) },
  0x2f: { name: '燃料残量', unit: '%', len: 1, decode: pct },
  0x33: { name: '大気圧', unit: 'kPa', len: 1, decode: (b) => b[0] },
  0x34: { name: '空燃比センサー（λ）', unit: '', len: 4, decode: (b) => (u16(b) * 2) / 65536 },
  0x42: { name: 'ECU電源電圧', unit: 'V', len: 2, decode: (b) => u16(b) / 1000 },
  0x43: { name: 'エンジン絶対負荷', unit: '%', len: 2, decode: (b) => (u16(b) * 100) / 255 },
  0x46: { name: '外気温', unit: '°C', len: 1, decode: temp },
  0x49: { name: 'アクセル開度', unit: '%', len: 1, decode: pct },
  0x5b: { name: 'HVバッテリー残量', unit: '%', len: 1, decode: pct },
  0x5c: { name: 'エンジン油温', unit: '°C', len: 1, decode: temp },
  0x5e: { name: '燃料流量', unit: 'L/h', len: 2, decode: (b) => u16(b) / 20 },
  0x61: { name: '要求トルク', unit: '%', len: 1, decode: (b) => b[0] - 125 },
  0x62: { name: '実トルク', unit: '%', len: 1, decode: (b) => b[0] - 125 },
  0x63: { name: '基準トルク', unit: 'N·m', len: 2, decode: (b) => u16(b) },
  // センサーA。先頭バイトは搭載センサーを示すビット
  0x66: { name: '吸入空気量（センサーA）', unit: 'g/s', len: 5, decode: (b) => (b[0] & 1 ? u16(b, 1) / 32 : null) },
  // 電圧・電流は対応ビットが立っているときだけ有効。電流は正=放電、負=充電
  0x9a: {
    name: 'HV電圧・電流', unit: '', len: 6,
    decode: (b) => ({
      volts: b[0] & 2 ? u16(b, 2) / 64 : null,
      amps: b[0] & 4 ? s16(b, 4) / 10 : null,
    }),
  },
};

export const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');

export function formatPid(pid, value) {
  if (value == null) return '';
  if (pid === 0x9a) return `${value.volts?.toFixed(1) ?? '--'} V / ${value.amps?.toFixed(1) ?? '--'} A`;
  return `${Math.round(value * 10) / 10} ${PIDS[pid].unit}`;
}

// シフトレンジ。標準の項目にはないので、ブレーキのコンピューター（28）の独自の項目 4004 から読む。
// 実車（2023年式ZR-V e:HEV）で P=0、R=1、N=2、D=3 を確認した（この車に B はない）。
// PID と重ならない番号を付けて、ほかの項目と同じように扱う
export const RANGE = 0x284004;
export const RANGE_AT = { ecu: '28', did: '4004', byte: 46 };
export const RANGE_NAMES = ['P', 'R', 'N', 'D'];
// ブレーキランプ（ペダルを踏むと1）はシフトレンジと同じ応答の中、ライトはメーターのコンピューター（60）の 7020。
// どちらも同じ実車で、操作した間だけ変わることを確認した（2026-12-26）
export const BRAKE = 0x284004_01, LIGHT = 0x607020_01;
export const BRAKE_AT = { byte: 15, bit: 0x01 };
export const LIGHT_AT = { ecu: '60', did: '7020', byte: 19, bit: 0x04 };
// 総走行距離（km）。メーターのコンピューター（60）の 7022 の、6番目から3バイト。
// 同じ実車で、日をおいて増えることと、エンジンのコンピューター（10）の 2660 の値と一致することを確認した
export const ODO = 0x607022;
export const ODO_AT = { ecu: '60', did: '7022', byte: 6 };
// 航続可能距離（km）。同じコンピューターの 702A の、14番目から2バイト。同じ応答にある燃費（8番目から、0.1km/L）と
// 計算用の燃料残量（12番目から、0.1L）の積に、給油の前（256km）と後（609km）の実車の記録で一致することを確認した
export const REACH = 0x60702a;
export const REACH_AT = { ecu: '60', did: '702A', byte: 14 };
// 今回の走行の燃費とEV比率（js/trip.js）。車から読む項目ではなく、アプリが計算した結果に付ける番号
export const TRIP = 0x1000001;
