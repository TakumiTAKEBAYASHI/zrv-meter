// 今いる場所の気温と天気。Open-Meteo（登録不要・非商用は無料）に、1kmほどの粗さに丸めた位置だけを送る
const API = 'https://api.open-meteo.com/v1/forecast';
const EVERY = 10 * 60000, RETRY = 2 * 60000, OLD = 40 * 60000; // 尋ねる間隔、失敗したときの間隔、古いとみなして消すまで
export const WEATHER_CREDIT = 'Weather data by Open-Meteo.com';

// 天気の番号（WMO）を、絵の種類にする。知らない番号は null
export function weatherKind(code, day) {
  if (code === 0 || code === 1) return day ? 'sun' : 'moon';
  if (code === 2) return day ? 'sunCloud' : 'moonCloud';
  if (code === 3) return 'cloud';
  if (code === 45 || code === 48) return 'fog';
  if ((code >= 51 && code <= 67) || (code >= 80 && code <= 82)) return 'rain';
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return 'snow';
  if (code >= 95 && code <= 99) return 'thunder';
  return null;
}

export const weatherUrl = ({ latitude, longitude }) => `${API}?${new URLSearchParams({
  latitude: latitude.toFixed(2), longitude: longitude.toFixed(2), current: 'temperature_2m,weather_code,is_day', timezone: 'UTC',
})}`;

// おおよその位置。衛星での精密な測位はさせない
const roughly = () => new Promise((done, fail) => {
  if (!navigator.geolocation) fail({ code: 1 });
  else navigator.geolocation.getCurrentPosition((p) => done(p.coords), fail, { enableHighAccuracy: false, maximumAge: EVERY, timeout: 30000 });
});

export class Weather {
  constructor(where = roughly, get = (url) => fetch(url, { signal: AbortSignal.timeout(15000) })) {
    Object.assign(this, { where, get, next: 0, busy: false, last: null });
  }

  // 今の { temp, kind, credit } か null。ask: 必要なら新しく尋ねてよいか
  look(now, ask) {
    if (ask && !this.busy && now >= this.next) this.load(now);
    return this.last && now - this.last.at < OLD ? this.last : null;
  }

  async load(now) {
    this.busy = true;
    this.next = now + RETRY;
    try {
      const at = await this.where(), res = await this.get(weatherUrl(at));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { temperature_2m: temp, weather_code: code, is_day: day } = (await res.json()).current;
      if (!Number.isFinite(temp)) throw new Error('気温がない');
      this.last = { temp, kind: weatherKind(code, day), credit: WEATHER_CREDIT, at: now, lat: at.latitude, lon: at.longitude };
      this.next = now + EVERY;
    } catch (e) {
      if (e?.code === 1) this.next = Infinity; // 位置情報が許可されていない。読み込み直すまで尋ねない
    } finally { this.busy = false; }
  }
}

// 絵（24×24）。[要素, 属性] の並び
const SUN = '#ffd23f', CLOUD = '#e9edf2', DROP = '#5cc1ff';
const ray = (cx, cy, r1, r2, from = 0, to = 8) => Array.from({ length: to - from }, (_, i) => {
  const a = ((i + from) * Math.PI) / 4, f = (r) => `${(cx + r * Math.sin(a)).toFixed(1)},${(cy - r * Math.cos(a)).toFixed(1)}`;
  return `M${f(r1)}L${f(r2)}`;
}).join('');
const line = (d, stroke, width = 2) => ['path', { d, fill: 'none', stroke, 'stroke-width': width, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }];
const cloud = (y = 0) => ['path', { d: `M7,${19 + y}A4.5,4.5 0 0 1 6.6,${10 + y}A5.8,5.8 0 0 1 17.6,${10.6 + y}A4.2,4.2 0 0 1 17.8,${19 + y}Z`, fill: CLOUD }];
const moon = (x, y, s) => ['path', { d: 'M9,1A9,9 0 1 0 18,12.5A7.4,7.4 0 0 1 9,1Z', fill: SUN, transform: `translate(${x} ${y}) scale(${s})` }];
export const WEATHER_ICONS = {
  sun: [['circle', { cx: 12, cy: 12, r: 4.8, fill: SUN }], line(ray(12, 12, 7.8, 10.6), SUN)],
  moon: [moon(2.4, 1.6, 1)],
  sunCloud: [['circle', { cx: 16.5, cy: 7.5, r: 3.8, fill: SUN }], line(ray(16.5, 7.5, 5.8, 7.4, -2, 4), SUN, 1.7), ['path', { d: cloud(2)[1].d, fill: CLOUD, stroke: '#050506', 'stroke-width': 1.4 }]],
  moonCloud: [moon(11, 0, 0.6), ['path', { d: cloud(2)[1].d, fill: CLOUD, stroke: '#050506', 'stroke-width': 1.4 }]],
  cloud: [cloud()],
  fog: [cloud(-5), line('M4,17.5H20M7,21.5H17', CLOUD)],
  rain: [cloud(-4), line('M8,18L6.8,21.5M12.6,18L11.4,21.5M17.2,18L16,21.5', DROP)],
  snow: [cloud(-4), ...[[7, 18.5], [12, 21.5], [17, 18.5]].map(([cx, cy]) => ['circle', { cx, cy, r: 1.5, fill: '#fff' }])],
  thunder: [cloud(-4), ['path', { d: 'M13,13L8.5,19H12L10.5,23.5L16,17H12.4L14.5,13Z', fill: SUN, stroke: '#050506', 'stroke-width': 0.8 }]],
};
export const WEATHER_NAMES = { sun: '晴れ', moon: '晴れ', sunCloud: '晴れ時々くもり', moonCloud: '晴れ時々くもり', cloud: 'くもり', fog: '霧', rain: '雨', snow: '雪', thunder: '雷雨' };
