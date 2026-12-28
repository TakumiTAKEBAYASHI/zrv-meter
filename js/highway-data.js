// 高速道路のデータ（data/highway.json）の読み書きの決まり。作るとき（tools/build-highway.mjs）と使うときで共用する
// kinds: S=SA、P=PA、J=JCT、I=IC、M=スマートIC、E=出口（都市高速など）
export function spotFrom(text, both = false) {
  const t = text.normalize('NFKC').replace(/[〈<＜]/g, '(').replace(/[〉>＞]/g, ')').replace(/I\.C\.?/g, 'IC');
  const way = t.match(/(上り|下り|内回り|外回り)/)?.[1] ?? '';
  let kinds = '';
  if (/SA(?![A-Za-z])|サービスエリア/.test(t)) kinds += 'S';
  if (/PA(?![A-Za-z])|パーキングエリア/.test(t)) kinds += 'P';
  if (/JCT|ジャンクション/i.test(t)) kinds += 'J';
  if (/スマート|SIC/.test(t)) kinds += 'M';
  else if (/IC|インターチェンジ|(?<!ス)インター$/.test(t)) kinds += 'I';
  const plain = (s) => s.replace(/スマートインターチェンジ|スマートインター|スマートIC|スマート|SIC|サービスエリア|パーキングエリア|ジャンクション|インターチェンジ|JCT|SA|PA|IC/gi, '')
    .replace(/(上り|下り|内回り|外回り)(線)?/g, '').replace(/出口$|出入口$|ランプ$/, '').replace(/[\/・、,\s]+/g, (m, i, all) => (i === 0 || i + m.length === all.length ? '' : ' ')).trim();
  // 「鏡石PA;鏡石スマートIC」のように並んでいるときは、同じ名前をまとめる
  const name = [...new Set(t.replace(/\([^)]*\)/g, '').split(/[;\/・]/).map(plain).filter(Boolean))].slice(0, 2).join('・');
  if (!name) return null;
  // 対面通行の道では、どちら向きの施設か線から分からないので、名前に残す
  return { kinds: kinds || 'E', name: both && way ? `${name}(${way})` : name };
}

const put = (v) => { let n = v < 0 ? ~(v << 1) : v << 1, s = ''; while (n >= 32) { s += String.fromCharCode((32 | (n & 31)) + 63); n >>>= 5; } return s + String.fromCharCode(n + 63); };
// 点の列 [緯度, 経度] を、差分の文字列にする（約1m単位）
export function encode(points) {
  let a = 0, b = 0, out = '';
  for (const [lat, lon] of points) { const y = Math.round(lat * 1e5), x = Math.round(lon * 1e5); out += put(y - a) + put(x - b); a = y; b = x; }
  return out;
}
export function decode(text) {
  const out = []; let i = 0, a = 0, b = 0;
  const take = () => { let n = 0, k = 0, c; do { c = text.charCodeAt(i++) - 63; n |= (c & 31) << k; k += 5; } while (c >= 32); return n & 1 ? ~(n >> 1) : n >> 1; };
  while (i < text.length) { a += take(); b += take(); out.push([a / 1e5, b / 1e5]); }
  return out;
}
