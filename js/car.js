// 後ろ斜め上から見た白いZR-Vと、流れるドットの路面（SVG）。
// 真後ろの写真から測った形（x: 横、y: 高さ）に奥行き z を加え、カメラを通して描く。
// 長さの単位は写真の1px（約2.6mm）。中心線は x=621、地面は y=695
const VIEW = '-968 -968 1936 1020';
const TILT = Math.PI / 6; // 見下ろす角度
const DIST = 2600; // カメラまでの距離
const SIN = Math.sin(TILT), COS = Math.cos(TILT);

// 横 X（中心から）、高さ h、奥行き z（前がプラス） → 画面の位置と縮尺
export function project(X, h, z) {
  const k = DIST / (DIST + z * COS - h * SIN);
  return [X * k, -(h * COS + z * SIN) * k, k];
}

// 車の後ろ側の面が、高さごとにどれだけ前へ傾いているか
const PROFILE = [[100, 360], [113, 330], [143, 195], [155, 185], [197, 150], [290, 60], [322, 38], [365, 18], [392, 26], [450, 26], [524, 14], [530, 0], [600, 0], [648, 25], [695, 60]];
export function rearDepth(x, y) {
  let i = PROFILE.findIndex(([py]) => py >= y);
  if (i < 0) i = PROFILE.length - 1;
  const [y1, z1] = PROFILE[i], [y0, z0] = PROFILE[Math.max(0, i - 1)];
  const base = y1 === y0 ? z1 : z0 + ((z1 - z0) * (y - y0)) / (y1 - y0);
  return base + (Math.max(0, Math.abs(x - 621) - 250) / 100) ** 2 * 90; // 角の丸み
}

const num = (p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`;
// 写真の座標で書いた線（M L H V Q Z）を立体に置き直す
function rear(d, depth = rearDepth) {
  let x = 0, y = 0;
  const at = (px, py) => num(project(px - 621, 695 - py, depth(px, py)));
  return d.replace(/([MLHVQZ])([^MLHVQZ]*)/g, (_, c, args) => {
    const n = (args.match(/-?[\d.]+/g) ?? []).map(Number);
    if (c === 'Z') return 'Z';
    if (c === 'H') { x = n[0]; return `L${at(x, y)}`; }
    if (c === 'V') { y = n[0]; return `L${at(x, y)}`; }
    const pts = [];
    for (let i = 0; i < n.length; i += 2) { [x, y] = [n[i], n[i + 1]]; pts.push(at(x, y)); }
    return c + pts.join(' ');
  });
}
const box = (x, y, w, h) => `M${x},${y}H${x + w}V${y + h}H${x}Z`;
// [X, y, z] の点を結んだ面
const face = (pts) => `M${pts.map(([X, y, z]) => num(project(X, 695 - y, z))).join('L')}Z`;
const both = (pts) => face([...pts, ...pts.map(([X, y, z]) => [-X, y, z]).reverse()]);

const p = (d, attrs) => `<path d="${rear(d)}" ${attrs}/>`;
const half = (id) => `<g id="${id}">
  <path d="${rear('M273,540H352V682Q350,696 336,696H300Q281,694 277,664Z', () => 90)}" fill="#2b2f36"/>
  ${p('M622,113Q500,111 440,121Q412,127 396,160L350,246Q330,284 303,308Q286,332 281,362Q268,400 267,450Q266,490 268,528L284,590Q296,634 318,646H622Z', 'fill="url(#car-body)"')}
  ${p('M270,394Q264,450 268,528L284,590Q296,634 318,646L330,640Q300,600 294,530Q288,450 300,386Z', 'fill="#7f8a97" opacity=".5"')}
  ${p('M622,143Q490,143 432,158Q408,164 394,190L352,277Q470,295 622,295Z', 'fill="#0b0d10"')}
  ${p('M622,197Q520,196 452,205Q424,198 404,212L362,272Q480,287 622,287Z', 'fill="url(#car-glass)"')}
  ${p('M344,280V322L352,392L372,524H622', 'class="car-seam"')}
  ${p('M518,363Q506,384 540,444H622V363Z', 'fill="#8f99a5" opacity=".4"')}
  ${p('M474,370Q440,392 430,424Q436,434 456,420Q500,392 518,366Z', 'fill="#8f99a5" opacity=".55"')}
  ${p('M352,478Q480,492 622,490V524H372Z', 'fill="#aab3bd" opacity=".55"')}
  ${p('M288,560Q292,532 330,529L622,527', 'class="car-seam"')}
  ${p('M300,590Q440,604 622,604V624H430L400,611H322Z', 'fill="#9da7b2" opacity=".6"')}
  ${p('M308,628Q312,610 334,610H396L432,618H622V648H430L410,656H330Q310,648 308,628Z', 'fill="url(#car-metal)"')}
  ${p(box(334, 627, 72, 27), 'fill="#0c0d0f" stroke="#e9edf1" stroke-width="6" stroke-linejoin="round"')}
  ${p(box(378, 536, 92, 11), 'fill="#8d1518"')}
  ${p('M303,309L341,321L346,390L299,382Q284,370 284,352Q288,326 303,309Z', 'fill="#1a1c20"')}
  ${p('M344,322L500,338L518,362L438,367Q402,368 380,383L351,391Z', 'fill="#1a1c20"')}
  ${p('M345,325L498,340L506,350L420,350L349,356Z', 'fill="#59616b" opacity=".6"')}
</g>`;

// 車体の上側（後ろから順に重ねると隠れるので、先に描く）
const SHOULDER = both([[-322, 330, 60], [-350, 322, 250], [-360, 318, 700], [-360, 318, 1150], [-352, 320, 1450], [-332, 318, 1640], [-270, 314, 1790], [-130, 312, 1850]]);
const CABIN = both([[-318, 300, 120], [-326, 300, 500], [-318, 300, 900], [-292, 270, 930], [-262, 180, 800], [-236, 150, 790], [-120, 142, 812]]);
const CREASE = face([[-262, 318, 1150], [-226, 312, 1800], [-214, 312, 1800], [-250, 318, 1150]]); // ボンネットの折れ線
// 実車より短くして、その先にフロントガラスとボンネットを見せる。純正メーターの自車と同じく、前へ細くしない
const ROOF = both([[-196, 146, 192], [-226, 142, 300], [-238, 130, 480], [-234, 128, 590], [-212, 130, 635], [-110, 126, 655]]);
const RAIL = face([[-205, 142, 230], [-226, 130, 480], [-222, 129, 595], [-213, 129, 595], [-216, 130, 480], [-196, 142, 230]]);
const MIRROR = face([[-345, 292, 985], [-425, 300, 960], [-432, 268, 965], [-405, 250, 975], [-350, 262, 990]]);
const FIN = `${face([[-9, 122, 300], [-3, 88, 290], [3, 88, 290], [9, 122, 300]])}`;
const SHADOW = both([[-300, 695, -70], [-385, 695, 40], [-395, 695, 900], [-360, 695, 1750]]);

// 点灯する部分の形。実車の点灯写真に合わせてある
const TAIL = [
  'M296,324L301,325Q301,350 309,354L340,359V371L303,368Q293,364 292,350Z', // 外側のL字
  'M348,367L357,365L391,356L401,354H473L476,361L402,363L392,366L359,378L349,379Z', // 内側へ伸びる線
].map((d) => rear(d));
const BRAKE = [rear('M296,372L339,376L343,387L301,381Z')]; // 外側ランプの一番下の列
const BRAKE_CELLS = rear('M302,375.5L309,376.2M314,377L320,377.8M324,378.4L330,379.4M333,380L338,382');
const TURN = [rear('M301,313L338,322.5L338.5,328L300,319Z')]; // 外側ランプの上端
const BACK = [rear('M434,340L468,342.5L469,348L436,346Z')]; // 内側ランプの上（バックランプ）
const TOP = [rear('M570,149H672V156H570Z')]; // 屋根の下のブレーキランプ
// 太さの違う薄い線を重ねて、にじむ光にする
const light = (cls, shapes, reach) => `<g class="car-light ${cls}">${
  Array.from({ length: 7 }, (_, i) => shapes.map((d) => `<path d="${d}" class="halo" stroke-width="${(reach * (7 - i)) / 7}"/>`).join('')).join('')
}${shapes.map((d) => `<path d="${d}" class="core"/>`).join('')}${shapes === BRAKE ? `<path d="${BRAKE_CELLS}" class="cells"/>` : ''}</g>`;
const mirror = (inner) => `<g transform="scale(-1 1)">${inner}</g>`;

// 路面のドット。1列を「長さ0の点線」1本で描くので、動かしても軽い
const GAP_X = 118, GAP_Z = 115, ROWS = 42, NEAR = -170;

export const LAMPS = ['tail', 'brake', 'head', 'high', 'left', 'right', 'back'];

// road: 流れるドットの路面を付けるか。付けないときは、前を照らす光を車線の幅に収める
export function buildCar(svg, road = true) {
  svg.setAttribute('viewBox', VIEW);
  svg.setAttribute('role', 'img');
  svg.classList.add('car');
  const id = `car-half-${Math.random().toString(36).slice(2, 8)}`;
  const pair = light('tail', TAIL, 26) + light('back', BACK, 48) + light('brake', BRAKE, 60);
  const unlit = `<path d="${TAIL.join('')}" fill="#5d1519"/><path d="${BRAKE[0]}" fill="#34383e"/><path d="${BACK[0]}" fill="#7b848f"/>`;
  const html = `<defs>
    <linearGradient id="car-body" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".4" stop-color="#eef1f5"/><stop offset=".7" stop-color="#ced5dd"/><stop offset="1" stop-color="#98a2ae"/></linearGradient>
    <linearGradient id="car-side" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#aab3be"/><stop offset="1" stop-color="#e6eaef"/></linearGradient>
    <linearGradient id="car-roof" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#d5dbe2"/><stop offset=".5" stop-color="#f6f8fa"/><stop offset="1" stop-color="#fff"/></linearGradient>
    <linearGradient id="car-glass" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#20262d"/><stop offset="1" stop-color="#515c69"/></linearGradient>
    <linearGradient id="car-metal" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#c9d0d7"/><stop offset="1" stop-color="#6d757f"/></linearGradient>
    <linearGradient id="car-dots" gradientUnits="userSpaceOnUse" x1="-968" x2="968" y1="0" y2="0"><stop offset="0" stop-color="#cfd3da" stop-opacity="0"/><stop offset=".25" stop-color="#cfd3da"/><stop offset=".75" stop-color="#cfd3da"/><stop offset="1" stop-color="#cfd3da" stop-opacity="0"/></linearGradient>
    <radialGradient id="car-beam"><stop offset="0" stop-color="#fff6ea" stop-opacity=".95"/><stop offset=".45" stop-color="#fff1e2" stop-opacity=".6"/><stop offset="1" stop-color="#fff1e2" stop-opacity="0"/></radialGradient>
    <radialGradient id="car-high"><stop offset="0" stop-color="#e2eeff"/><stop offset=".5" stop-color="#a9cdff" stop-opacity=".6"/><stop offset="1" stop-color="#7fb4ff" stop-opacity="0"/></radialGradient>
  </defs>
  <g class="car-road"></g>
  <ellipse class="car-light head" cx="0" cy="${road ? -690 : -770}" rx="${road ? 740 : 430}" ry="${road ? 200 : 170}" fill="url(#car-beam)"/>
  <ellipse class="car-light high" cx="0" cy="${road ? -755 : -780}" rx="${road ? 880 : 500}" ry="${road ? 210 : 180}" fill="url(#car-high)"/>
  <path d="${SHADOW}" fill="#030304" opacity=".8" stroke="#030304" stroke-width="30" stroke-opacity=".5" stroke-linejoin="round"/>
  <path d="${SHOULDER}" fill="url(#car-side)"/>
  <path d="${CREASE}" fill="#8d98a5"/>${mirror(`<path d="${CREASE}" fill="#8d98a5"/>`)}
  <path d="${MIRROR}" fill="#c3cad2"/>${mirror(`<path d="${MIRROR}" fill="#c3cad2"/>`)}
  <path d="${CABIN}" fill="#1b2027" stroke="#0d0f12" stroke-width="4"/>
  <path d="${ROOF}" fill="url(#car-roof)"/>
  <path d="${RAIL}" fill="#aeb7c1"/>${mirror(`<path d="${RAIL}" fill="#aeb7c1"/>`)}
  ${half(id)}<use href="#${id}" transform="scale(-1 1)"/>
  ${p('M610,143.5H632V198H610Z', 'fill="#0b0d10"')}${p('M610,197H632V287H610Z', 'fill="url(#car-glass)"')}
  <path d="${FIN}" fill="#59626d"/>
  ${p('M628,266Q640,262 700,265L802,276L800,280L700,277L650,284H630Q624,276 628,266Z', 'fill="#050607"')}
  ${p('M602,304H640L636,329H606Z', 'fill="#c3cad2" stroke="#7d8793" stroke-width="3"')}
  ${p(box(552, 379, 138, 70), 'fill="#f7f8f9" stroke="#77818d" stroke-width="3"')}
  ${p('M552,152H690', 'stroke="#5a1113" stroke-width="8"')}
  ${unlit}${mirror(unlit)}${pair}${mirror(pair)}${light('brake', TOP, 46)}
  ${light('left', TURN, 60)}${mirror(light('right', TURN, 60))}`;
  // 2台目を置いても、隠れているほうの色を参照しないように、名前を分ける
  svg.innerHTML = html.replace(/(id="|url\(#)car-(body|side|roof|glass|metal|beam|high)\b/g, `$1${id}-$2`);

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
