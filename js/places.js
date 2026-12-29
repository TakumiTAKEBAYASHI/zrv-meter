// 目的地の検索。施設名は Photon（OpenStreetMap のデータ）、住所は国土地理院の住所検索に尋ねる。
// 検索の言葉と、おおよその現在地（約1km単位）が送られる。入力の途中では送らず、「検索」を押したときだけ尋ねる
const PHOTON = 'https://photon.komoot.io/api/';
const LOOKUP = 'https://nominatim.openstreetmap.org/lookup'; // 店舗名。検索したときに、1回だけまとめて尋ねる（毎秒1回までの決まり）
const GSI = 'https://msearch.gsi.go.jp/address-search/AddressSearch';
const RAD = Math.PI / 180;

// 2点の距離（m）と、a から見た b の方角（度、北が0で右回り）
export function toward(a, b) {
  const n = (b.lat - a.lat) * 111320, e = (b.lon - a.lon) * 111320 * Math.cos(((a.lat + b.lat) / 2) * RAD);
  return { m: Math.hypot(e, n), deg: ((Math.atan2(e, n) / RAD) + 360) % 360 };
}
export const distanceText = (m) => (m < 1000 ? `${Math.round(m / 10) * 10}m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)}km`);

// 種類で探せる施設。[呼び名, OpenStreetMap の種類…]
export const KINDS = {
  fuel: ['ガソリンスタンド', 'amenity:fuel'], convenience: ['コンビニ', 'shop:convenience'], parking: ['駐車場', 'amenity:parking'], toilets: ['トイレ', 'amenity:toilets'],
  restaurant: ['飲食店', 'amenity:restaurant', 'amenity:fast_food'], cafe: ['カフェ', 'amenity:cafe'], supermarket: ['スーパー', 'shop:supermarket'], pharmacy: ['薬局', 'amenity:pharmacy', 'shop:chemist'],
  hospital: ['病院', 'amenity:hospital', 'amenity:clinic'], charging: ['充電スタンド', 'amenity:charging_station'], hotel: ['ホテル', 'tourism:hotel'], bath: ['温泉・銭湯', 'amenity:public_bath'],
  bank: ['銀行・ATM', 'amenity:bank', 'amenity:atm'], carwash: ['洗車場', 'amenity:car_wash'], station: ['駅', 'railway:station'],
};

export const isAddress = (q) => /[0-9０-９一二三四五六七八九十](丁目|番|号|-|−|ー|$)/.test(q) && /[都道府県市区町村郡]|丁目|番/.test(q);
const inJapan = ({ lat, lon }) => lat > 20 && lat < 46 && lon > 122 && lon < 154;

// label: 名前のない施設の呼び名
export function fromPhoton(json, label = '') {
  const list = (json?.features ?? []).filter((f) => f.properties?.name || label).map(({ properties: p, geometry }) => ({
    name: p.name || label, lat: geometry.coordinates[1], lon: geometry.coordinates[0],
    detail: [...new Set([p.state, p.county, p.city, p.district ?? p.locality, p.street].filter(Boolean))].join(' '),
    area: [p.district ?? p.locality, p.street].filter((v) => v && v !== p.name && !/^[\d-]+$/.test(v)).join(' '),
    id: p.osm_id && p.osm_type ? `${p.osm_type}${p.osm_id}` : '',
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

// 「氏家駅」は、地図のデータでは「氏家」という駅。名前だけで探すとバス停や交番が先に出るので、駅に絞って探す
async function station(q, near) {
  const name = q.replace(/^JR\s*/i, '').replace(/駅$/, '');
  if (!name || !q.endsWith('駅')) return null;
  const at = near ? { lat: near.lat.toFixed(2), lon: near.lon.toFixed(2) } : {};
  const list = await ask(PHOTON, { q: `${name}駅`, limit: 10, lang: 'default', countrycode: 'JP', osm_tag: 'railway:station', ...at }).then(fromPhoton).catch(() => []);
  const p = list.find((o) => inJapan(o) && plain(o.name.replace(/駅$/, '')) === plain(name));
  return p ? { ...p, name: `${name}駅` } : null;
}

// 種類で、近い順に探す
async function nearby(kind, base) {
  const [label, ...tags] = KINDS[kind], at = { lat: base.lat.toFixed(2), lon: base.lon.toFixed(2) };
  for (const radius of [5, 30]) {
    const found = (await Promise.all(tags.map((t) => ask('https://photon.komoot.io/reverse', { ...at, radius, limit: 40, lang: 'default', osm_tag: t })))).flatMap((j) => fromPhoton(j, label)).filter(inJapan);
    if (found.length) return found.sort((a, b) => toward(base, a).m - toward(base, b).m);
  }
  return [];
}
const plain = (s) => s.normalize('NFKC').toLowerCase().replace(/[\s\-‐−ー・]/g, '').replace(/eneos/g, 'エネオス').replace(/lawson/g, 'ロソン').replace(/familymart|ファミマ/g, 'ファミリマト');

// 音声検索。place の周り（なければ現在地の周り）で、種類か言葉に合うものを探す。{ places, around: 周りを探した場所 }
export async function find({ kind, words, place }, near) {
  let base = near;
  if (place) {
    base = await station(place, near) ?? (await search(place, near))[0];
    if (!base) throw new Error(`「${place}」が見つかりませんでした。`);
  }
  const around = place ? base.name : '';
  if (kind && base) {
    const all = await nearby(kind, base), same = words ? all.filter((p) => plain(p.name).includes(plain(words))) : all;
    if (same.length) return { places: same.slice(0, 8), around };
  }
  if (words) return { places: await search(words, base), around };
  if (kind && !base) throw new Error('現在地が分からないため、近くを探せません。場所の名前も一緒に話してください。');
  return { places: place && !kind ? [base] : [], around: kind ? around : '' };
}

// 「エネオス」と「氏家西SS」のように、店の名前に店舗名を足す
export function withBranch(name, branch) {
  const b = (branch ?? '').normalize('NFKC').split(';')[0].trim();
  if (!b || plain(name).includes(plain(b))) return name;
  return plain(b).startsWith(plain(name)) ? b : `${name} ${b}`;
}
const branches = new Map(); // 一度尋ねた店は、もう尋ねない
// 地図のデータに店舗名があれば足す。取れなくても、元の名前のまま使える
export async function addBranches(places) {
  const ids = places.map((p) => p.id).filter((id) => id && !branches.has(id));
  if (ids.length) {
    try {
      const res = await fetch(`${LOOKUP}?${new URLSearchParams({ osm_ids: ids.join(), format: 'jsonv2', extratags: 1, addressdetails: 0 })}`, { signal: AbortSignal.timeout(2500) });
      if (res.ok) {
        for (const x of await res.json()) branches.set(`${x.osm_type[0].toUpperCase()}${x.osm_id}`, x.extratags?.['branch:ja'] ?? x.extratags?.branch ?? '');
        for (const id of ids) if (!branches.has(id)) branches.set(id, '');
      }
    } catch { /* 店舗名なしで出す */ }
  }
  return places.map((p) => ({ ...p, name: withBranch(p.name, branches.get(p.id)) }));
}
