// 太陽の高さから、地図の色を選ぶ。計算はこの端末の中だけで行う
const RAD = Math.PI / 180;

// 太陽の高度（度）。誤差は1度未満
export function sunAltitude(ms, lat, lon) {
  const d = ms / 86400000 - 10957.5; // 2000年1月1日正午（UTC）からの日数
  const g = (357.529 + 0.98560028 * d) * RAD;
  const long = (280.459 + 0.98564736 * d + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g)) * RAD;
  const tilt = 23.439 * RAD;
  const right = Math.atan2(Math.cos(tilt) * Math.sin(long), Math.cos(long)), dec = Math.asin(Math.sin(tilt) * Math.sin(long));
  const hour = (280.46061837 + 360.98564736629 * d + lon) * RAD - right;
  return Math.asin(Math.sin(lat * RAD) * Math.sin(dec) + Math.cos(lat * RAD) * Math.cos(dec) * Math.cos(hour)) / RAD;
}

// 昼は明るく、日の出・日の入りの前後は中間、夜は暗く。at: 現在地（まだ分からなければ東京とみなす）
export function themeAt(ms, at) {
  const h = sunAltitude(ms, at?.lat ?? 35.68, at?.lon ?? 139.77);
  return h > 4 ? 'light' : h > -6 ? 'dusk' : 'dark';
}
