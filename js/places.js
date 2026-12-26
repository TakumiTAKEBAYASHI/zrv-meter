// 目的地の検索。施設名は Photon（OpenStreetMap のデータ）、住所は国土地理院の住所検索に尋ねる。
// 検索の言葉と、おおよその現在地（約1km単位）が送られる。入力の途中では送らず、「検索」を押したときだけ尋ねる
const PHOTON = 'https://photon.komoot.io/api/';
const GSI = 'https://msearch.gsi.go.jp/address-search/AddressSearch';
const RAD = Math.PI / 180;

// 2点の距離（m）と、a から見た b の方角（度、北が0で右回り）
export function toward(a, b) {
  const n = (b.lat - a.lat) * 111320, e = (b.lon - a.lon) * 111320 * Math.cos(((a.lat + b.lat) / 2) * RAD);
  return { m: Math.hypot(e, n), deg: ((Math.atan2(e, n) / RAD) + 360) % 360 };
}
export const distanceText = (m) => (m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)}km`);

export const isAddress = (q) => /[0-9０-９一二三四五六七八九十](丁目|番|号|-|−|ー|$)/.test(q) && /[都道府県市区町村郡]|丁目|番/.test(q);
const inJapan = ({ lat, lon }) => lat > 20 && lat < 46 && lon > 122 && lon < 154;

export function fromPhoton(json) {
  const list = (json?.features ?? []).filter((f) => f.properties?.name).map(({ properties: p, geometry }) => ({
    name: p.name, lat: geometry.coordinates[1], lon: geometry.coordinates[0],
    detail: [...new Set([p.state, p.county, p.city, p.district ?? p.locality, p.street].filter(Boolean))].join(' '),
    stop: ['bus_stop', 'traffic_signals', 'bicycle_rental', 'dog_park'].includes(p.osm_value),
  }));
  return [...list.filter((p) => !p.stop), ...list.filter((p) => p.stop)].map(({ stop, ...p }) => (stop ? { ...p, detail: `${p.detail}（バス停など）` } : p));
}
export const fromGsi = (json) => (Array.isArray(json) ? json : []).slice(0, 5)
  .map(({ geometry, properties }) => ({ name: properties.title, lat: geometry.coordinates[1], lon: geometry.coordinates[0], detail: '住所' }));

// 同じ名前で近くにあるものは1つにまとめる
export function merge(...lists) {
  const out = [];
  for (const p of lists.flat()) if (inJapan(p) && !out.some((o) => o.name === p.name && toward(o, p).m < 500)) out.push(p);
  return out.slice(0, 8);
}

async function ask(url, params) {
  const res = await fetch(`${url}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
// near: { lat, lon } か null
export async function search(q, near) {
  const place = near ? { lat: near.lat.toFixed(2), lon: near.lon.toFixed(2) } : {};
  // 住所が見つかればそれだけを出す（施設名の検索では、番地の数字に似ただけの場所が混ざる）
  const homes = isAddress(q) ? merge(await ask(GSI, { q }).then(fromGsi).catch(() => [])) : [];
  if (homes.length) return homes;
  // lang=default は現地の表記（日本語）
  return merge(fromPhoton(await ask(PHOTON, { q, limit: 10, lang: 'default', countrycode: 'JP', ...place })));
}
