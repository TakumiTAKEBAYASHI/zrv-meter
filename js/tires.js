// タイヤの空気圧と温度の表示に使う判定
import { config } from './config.js';

export const WHEELS = [['fl', '左前'], ['fr', '右前'], ['rl', '左後'], ['rr', '右後']];

// t: { kPa, temp } か null。範囲を外れた項目を返す
export function tireAlert(t, limit = config.tires) {
  return {
    pressure: t?.kPa != null && (t.kPa < limit.min || t.kPa > limit.max),
    temp: t?.temp != null && t.temp > limit.maxTemp,
  };
}
