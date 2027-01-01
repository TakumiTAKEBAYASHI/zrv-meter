// 後ろ斜め上から見た白いZR-Vと、流れるドットの路面（SVG）。原点は、車の中心線とタイヤの接地面の交わるところ
import { BOX } from './car-photo.js';

const VIEW = '-968 -968 1936 1020';
const TILT = Math.PI / 6; // 見下ろす角度
const DIST = 2600; // カメラまでの距離
const SIN = Math.sin(TILT), COS = Math.cos(TILT);

// 横 X（中心から）、高さ h、奥行き z（前がプラス） → 画面の位置と縮尺
export function project(X, h, z) {
  const k = DIST / (DIST + z * COS - h * SIN);
  return [X * k, -(h * COS + z * SIN) * k, k];
}

// 車の形。メーカーの公式サイトにある、後ろ斜め上からの画像を見て線を起こした（x: 横、y: 下向き）。左半分だけを書き、右は折り返す
const MID = 458, GROUND = 1066, SIZE = 2.2; // 車の中心線、タイヤの接地面、VIEW の長さへの倍率
// 中心線の上で始まり中心線の上で終わる線（M L H V Q）に、折り返した右半分をつないで1つの面にする。2枚に分けると、真ん中に継ぎ目が見える
const closed = (d) => {
  const steps = [];
  let x = 0, y = 0;
  for (const [, c, args] of d.matchAll(/([MLHVQ])([^MLHVQ]*)/g)) {
    const n = args.match(/-?[\d.]+/g).map(Number), from = [x, y];
    if (c === 'H') [x] = n; else if (c === 'V') [y] = n; else [x, y] = n.slice(-2);
    if (c !== 'M') steps.push({ from, bend: c === 'Q' ? n.slice(0, 2) : null });
  }
  const right = ([px, py]) => `${MID * 2 - px},${py}`;
  return `${d}${steps.reverse().map(({ from, bend }) => (bend ? `Q${right(bend)} ${right(from)}` : `L${right(from)}`)).join('')}Z`;
};
const shape = (d, fill, more = '') => `<path d="${d}" fill="${fill}"${more}/>`;
const twin = (d) => `<g>${d}</g><g transform="translate(${MID * 2} 0) scale(-1 1)">${d}</g>`; // 左右に1つずつ
const seam = (d) => `<path d="${d}" class="car-seam"/>`;
const SHADOW = 'M296,1040Q298,1070 325,1076Q380,1086 458,1086Q536,1086 591,1076Q618,1070 620,1040Z';
const BODY = [
  twin(shape('M299,985L300,1050Q302,1064 310,1067H332Q341,1065 342,1050V1010Z', '#0a0b0d')), // タイヤ
  shape(closed('M458,1036H320L340,1057H458'), '#15171a'),
  // ミラー
  twin(shape('M299,801Q300,796 310,794Q322,791 327,793Q331,797 331.5,811L337,815L331,820L329,825L323,813.5H304Q298,811 299,801Z', '#14181b', ' stroke="#56606b" stroke-width=".9"')),
  twin(shape('M303,801Q305,797 312,795.5Q321,793.5 325,795Q327.5,799 328,811H304.5Q302,808 303,801Z', '#303a40')),
  // 車体
  shape(closed('M458,754Q400,755 368,760Q361,761 358,765Q351,780 346,794Q336,809 326,822Q322,838 318,850Q309,872 305,885Q299,905 298,945L299,990Q301,1006 304,1015Q306,1027 313,1036Q321,1044 331,1050L345,1040H458'), 'url(#car-body)'),
  twin(shape('M340,804L326,822Q322,838 318,850Q309,872 305,885Q299,905 298,945L299,990Q301,1006 304,1015L311,1018Q306,975 309,938L308,915Q309,902 315,899L327,874L324,868Q327,840 337,812Z', '#8e98a4', ' opacity=".42"')),
  twin(shape('M356,770Q352,778 349,788Q345,800 337,812Q331,827 328,845Q325,858 324,868L326,874Q332,861 337,849Q345,833 349,817Q352,800 356,770Z', '#090b0e')),
  // 屋根
  shape(closed('M458,754Q400,755 368,760L367,773Q385,766 458,764'), '#b9c1ca', ' opacity=".75"'),
  twin(shape('M367,760Q361,761 358,765L356,778Q353,800 350,817Q346,832 340,845L350,838Q356,824 361,820L369,816Q366,790 367,760Z', '#9aa4af', ' opacity=".38"')),
  twin(seam('M367,761Q365,780 366,794L369,815M350,839Q355,826 361,820Q366,816 380,814Q420,811 458,811')),
  // 後ろの窓
  shape(closed('M458,830.5Q395,831 366,836Q357,838 351,840Q345,858 342,870Q339,880 337,889Q352,895 375,898.5Q410,903 458,903'), 'url(#car-glass)'),
  twin('<path d="M337,890.5Q352,896 375,899.7Q410,904.3 458,904.3" fill="none" stroke="#fff" stroke-width="1.4"/>'),
  // 荷室のドアの面
  shape(closed('M458,921L402,922Q360,915 337,912V894Q352,898 375,901.5Q410,906 458,906'), '#98a2ad', ' opacity=".5"'),
  twin(seam('M337,891V912M339,945Q341,962 345,980L350,999M409,935.5H458')),
  twin(shape('M409,936H366Q356,940 348,944Q352,958 362,962Q368,963 372,960Q394,951 409,936Z', '#a4adb7', ' opacity=".4"')),
  twin(shape('M409,936H391Q385,948 371,960Q396,951 409,936Z', '#707a86', ' opacity=".55"')),
  shape(closed('M458,999H326Q314,1000 311,1018L304,1015Q299,1000 299,979Q340,984 400,985L458,986'), '#8f99a4', ' opacity=".55"'),
  // バンパー
  twin(seam('M311,1018Q314,1000 326,999.5H458')),
  shape(closed('M458,1036H385Q372,1031 345,1029Q325,1027 316,1038L313,1036Q306,1027 304,1015L311,1018Q325,1012 400,1013.5L458,1014'), '#87919c', ' opacity=".6"'),
  twin('<rect x="353.5" y="1004.5" width="36.5" height="3.6" rx="1.8" fill="#8d1518"/>'),
  shape(closed('M458,1037.5H392Q380,1037 372,1034Q345,1031.5 331,1032.5Q321,1034 319,1042L331,1050V1043Q334,1038 345,1038.5Q370,1040 385,1041.5H458'), 'url(#car-metal)'),
  twin(shape('M342,1040.5L361,1041.5Q366,1042 365.5,1045L364,1050Q363,1053 358,1053L342,1052Q333,1051 331.5,1047Q332,1041 342,1040.5Z', '#07080a', ' stroke="#dfe4e9" stroke-width="1.8"')),
  // ランプの枠とレンズ
  twin(shape('M315,900Q310,901 309,912Q307,925 310,932Q313,940 325,942Q335,944 343,945Q350,943 366,936.5Q385,935 410,935L403,924Q360,916 338,913Q327,910 319.5,907L317,914L314,912Q314,905 315,900Z', '#14161a')),
  twin(shape('M318,912Q327,914 338,916L401,926L406,932.5L366,932Q350,935 342,938Q325,936 319,928Z', '#4a525b')),
].join('');

// 点灯する部分の形
const TAIL = ['M314.5,915L318.5,917Q319,927 326,931.5Q332,934.5 342,934Q350,933.5 360,930Q375,929.5 394,930.8V933.8L366,934Q352,938 342,938.5Q327,938 320,932.5Q314.5,926 314.5,915Z'];
const BRAKE = ['M316,932Q325,939 337,940.3V943.6Q326,942 319,939.2Q314,936.5 312.5,931Z']; // 外側ランプの一番下の列
const BRAKE_CELLS = 'M316.5,935L319,937M322.5,938.8L325.5,939.8M329.5,940.8L333.5,941.6';
const TURN = ['M319.5,908.5L336,913.5V917L318.5,913Z']; // 外側ランプの上端
const BACK = ['M366,921.5L392,925.5V928.8L367,925.5Z']; // 内側ランプの上（バックランプ）
const TOP = ['M432,832.5H484V835.6H432Z']; // 屋根の下のブレーキランプ
// 太さの違う薄い線を重ねて、にじむ光にする
const light = (cls, shapes, reach) => `<g class="car-light ${cls}">${
  Array.from({ length: 7 }, (_, i) => shapes.map((d) => `<path d="${d}" class="halo" stroke-width="${((reach * (7 - i)) / 7 / SIZE).toFixed(1)}"/>`).join('')).join('')
}${shapes.map((d) => `<path d="${d}" class="core"/>`).join('')}${shapes === BRAKE ? `<path d="${BRAKE_CELLS}" class="cells"/>` : ''}</g>`;
const mirror = (inner) => `<g transform="translate(${MID * 2} 0) scale(-1 1)">${inner}</g>`;

// 路面のドット。1列を「長さ0の点線」1本で描くので、動かしても軽い
const GAP_X = 118, GAP_Z = 115, ROWS = 42, NEAR = -170;

export const LAMPS = ['tail', 'brake', 'head', 'high', 'left', 'right', 'back'];

// 画面にあるすべての車の、絵と画像の切り替え
const shows = [];
let photo = null;
// url: 切り抜いた車の画像（js/car-photo.js）か、元の絵に戻すなら null
export function showPhoto(url) {
  photo = url;
  for (const show of shows) show();
}

// road: 流れるドットの路面を付けるか。付けないときは、前を照らす光を車線の幅に収める
export function buildCar(svg, road = true) {
  svg.setAttribute('viewBox', VIEW);
  svg.setAttribute('role', 'img');
  svg.classList.add('car');
  const id = `car-half-${Math.random().toString(36).slice(2, 8)}`;
  const pair = light('tail', TAIL, 26) + light('back', BACK, 48) + light('brake', BRAKE, 60);
  const unlit = `<path d="${TAIL.join('')}" fill="#7a1a20"/><path d="${BRAKE[0]}" fill="#34383e"/><path d="${BACK[0]}" fill="#7b848f"/>`;
  const html = `<defs>
    <linearGradient id="car-body" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".62" stop-color="#f3f5f8"/><stop offset="1" stop-color="#c3cad2"/></linearGradient>
    <linearGradient id="car-glass" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#07090b"/><stop offset=".55" stop-color="#12161b"/><stop offset="1" stop-color="#2a323b"/></linearGradient>
    <linearGradient id="car-metal" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#c9d0d7"/><stop offset="1" stop-color="#6d757f"/></linearGradient>
    <linearGradient id="car-dots" gradientUnits="userSpaceOnUse" x1="-968" x2="968" y1="0" y2="0"><stop offset="0" stop-color="#cfd3da" stop-opacity="0"/><stop offset=".25" stop-color="#cfd3da"/><stop offset=".75" stop-color="#cfd3da"/><stop offset="1" stop-color="#cfd3da" stop-opacity="0"/></linearGradient>
    <radialGradient id="car-beam"><stop offset="0" stop-color="#fff6ea" stop-opacity=".95"/><stop offset=".45" stop-color="#fff1e2" stop-opacity=".6"/><stop offset="1" stop-color="#fff1e2" stop-opacity="0"/></radialGradient>
    <radialGradient id="car-high"><stop offset="0" stop-color="#e2eeff"/><stop offset=".5" stop-color="#a9cdff" stop-opacity=".6"/><stop offset="1" stop-color="#7fb4ff" stop-opacity="0"/></radialGradient>
  </defs>
  <g class="car-road"></g>
  <ellipse class="car-light head" cx="0" cy="${road ? -610 : -670}" rx="${road ? 740 : 430}" ry="${road ? 200 : 170}" fill="url(#car-beam)"/>
  <ellipse class="car-light high" cx="0" cy="${road ? -660 : -690}" rx="${road ? 880 : 500}" ry="${road ? 210 : 180}" fill="url(#car-high)"/>
  <g transform="scale(${SIZE}) translate(${-MID} ${-GROUND})">
  <path d="${SHADOW}" fill="#030304" opacity=".8" stroke="#030304" stroke-width="12" stroke-opacity=".4" stroke-linejoin="round"/>
  <g class="car-drawn">${BODY}
  <path d="M455,801.5L456.8,795Q458,792 459.2,795L461,801.5Z" fill="#6f7883"/>
  <rect x="449.5" y="909" width="17" height="11.5" rx="3" class="car-seam"/><path d="M453.5,910.5L454.8,919M462.5,910.5L461.2,919M454.3,915.5H461.7" stroke="#39414a" stroke-width="1.8" fill="none"/>
  <rect x="427" y="939" width="62" height="30" rx="1.5" fill="#f4f6f8" stroke="#7d8793" stroke-width="1.2"/>
  ${unlit}${mirror(unlit)}</g>
  <image x="${BOX.x}" y="${BOX.y}" width="${BOX.width}" height="${BOX.height}" preserveAspectRatio="none" style="display:none"/>
  ${pair}${mirror(pair)}${light('brake', TOP, 46)}
  ${light('left', TURN, 60)}${mirror(light('right', TURN, 60))}
  </g>`;
  // 2台目を置いても、隠れているほうの色を参照しないように、名前を分ける
  svg.innerHTML = html.replace(/(id="|url\(#)car-(body|glass|metal|beam|high)\b/g, `$1${id}-$2`);

  const drawn = svg.querySelector('.car-drawn'), picture = svg.querySelector('image');
  const show = () => {
    drawn.style.display = photo ? 'none' : '';
    picture.style.display = photo ? '' : 'none';
    if (photo) picture.setAttribute('href', photo); else picture.removeAttribute('href');
  };
  shows.push(show);
  show();

  const ground = svg.querySelector('.car-road');
  const rows = Array.from({ length: road ? ROWS : 0 }, () => {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    ground.append(line);
    return line;
  });
  let travel = 0;
  const drawRoad = () => {
    rows.forEach((line, i) => {
      // 千鳥の並びが崩れないよう、2列分を1周期にする
      let n = i - travel / GAP_Z;
      n = ((n % ROWS) + ROWS) % ROWS;
      const [, y, k] = project(0, 0, NEAR + n * GAP_Z);
      const gap = GAP_X * k;
      const start = -Math.ceil(1000 / gap) * gap + (i % 2 ? gap / 2 : 0);
      line.setAttribute('d', `M${start.toFixed(1)},${y.toFixed(1)}H1000`);
      line.setAttribute('stroke-width', (17 * k).toFixed(1));
      line.setAttribute('stroke-dasharray', `0.01 ${gap.toFixed(2)}`);
      line.setAttribute('stroke-opacity', (0.75 * Math.min(1, n / 1.5) * (1 - n / ROWS)).toFixed(2));
    });
  };
  drawRoad();

  return {
    // 例: set({ tail: true, brake: false }) 。省略したランプは消灯
    set(on) {
      for (const name of LAMPS) svg.classList.toggle(`on-${name}`, !!on[name]);
    },
    // ms の間 kmh で走ったぶん路面を流す。実際の速さでは逆回転に見えるので、ゆっくりめにしてある
    move(ms, kmh) {
      if (!(kmh > 0)) return;
      travel = (travel + (Math.min(130, kmh) * 8 * Math.min(100, ms)) / 1000) % (GAP_Z * ROWS);
      drawRoad();
    },
  };
}
