// 後ろから見た白いZR-Vのアイコン（SVG）。ランプの状態を set() で切り替える。
// 左半分だけを描き、中心線 x=621 で反転して右半分にする（継ぎ目が出ないよう x=622 まで描く）
const VIEW = '60 40 1122 680';

const half = (id) => `<g id="${id}">
  <path d="M273,540H352V682Q350,696 336,696H300Q281,694 277,664Z" fill="#2b2f36"/>
  <path d="M285,600V690M299,640V694M314,646V694M329,650V694" stroke="#15171a" stroke-width="4"/>
  <path d="M358,220Q346,208 331,214Q322,221 326,240Q336,252 352,246Z" fill="#aeb6c0"/>
  <path d="M622,113Q500,111 440,121Q412,127 396,160L350,246Q330,284 303,308Q286,332 281,362Q268,400 267,450Q266,490 268,528L284,590Q296,634 318,646H622Z" fill="url(#car-body)"/>
  <path d="M270,394Q264,450 268,528L284,590Q296,634 318,646L330,640Q300,600 294,530Q288,450 300,386Z" fill="#7f8a97" opacity=".5"/>
  <path d="M622,143Q490,143 432,158Q408,164 394,190L352,277Q470,295 622,295Z" fill="#0b0d10"/>
  <path d="M622,197Q520,196 452,205Q424,198 404,212L362,272Q480,287 622,287Z" fill="url(#car-glass)"/>
  <path d="M344,280V322L352,392L372,524H622" class="car-seam"/>
  <path d="M518,363Q506,384 540,444H622V363Z" fill="#8f99a5" opacity=".4"/>
  <path d="M474,370Q440,392 430,424Q436,434 456,420Q500,392 518,366Z" fill="#8f99a5" opacity=".55"/>
  <path d="M352,478Q480,492 622,490V524H372Z" fill="#aab3bd" opacity=".55"/>
  <path d="M288,560Q292,532 330,529L622,527" class="car-seam"/>
  <path d="M300,590Q440,604 622,604V624H430L400,611H322Z" fill="#9da7b2" opacity=".6"/>
  <path d="M308,628Q312,610 334,610H396L432,618H622V648H430L410,656H330Q310,648 308,628Z" fill="url(#car-metal)"/>
  <rect x="331" y="625" width="78" height="31" rx="11" fill="#0c0d0f" stroke="#e9edf1" stroke-width="5"/>
  <rect x="378" y="536" width="92" height="11" rx="3" fill="#8d1518"/>
  <path d="M303,309L341,321L346,390L299,382Q284,370 284,352Q288,326 303,309Z" fill="#1a1c20"/>
  <path d="M344,322L500,338L518,362L438,367Q402,368 380,383L351,391Z" fill="#1a1c20"/>
  <path d="M345,325L498,340L506,350L420,350L349,356Z" fill="#59616b" opacity=".6"/>
</g>`;

// 点灯する部分の形。実車の点灯写真に合わせてある
const TAIL = [
  'M296,324L301,325Q301,350 309,354L340,359V371L303,368Q293,364 292,350Z', // 外側のL字
  'M348,367L357,365L391,356L401,354H473L476,361L402,363L392,366L359,378L349,379Z', // 内側へ伸びる線
];
const BRAKE = ['M296,372L339,376L343,387L301,381Z']; // 外側ランプの一番下の列
const BRAKE_CELLS = 'M302,375.5L309,376.2M314,377L320,377.8M324,378.4L330,379.4M333,380L338,382';
const TURN = ['M301,313L338,322.5L338.5,328L300,319Z']; // 外側ランプの上端
const BACK = ['M434,340L468,342.5L469,348L436,346Z']; // 内側ランプの上（バックランプ）
const TOP = ['M570,149H672V155H570Z']; // 屋根の下のブレーキランプ
// 太さの違う薄い線を重ねて、にじむ光にする
const light = (cls, shapes, reach) => `<g class="car-light ${cls}">${
  Array.from({ length: 7 }, (_, i) => shapes.map((d) => `<path d="${d}" class="halo" stroke-width="${(reach * (7 - i)) / 7}"/>`).join('')).join('')
}${shapes.map((d) => `<path d="${d}" class="core"/>`).join('')}${shapes === BRAKE ? `<path d="${BRAKE_CELLS}" class="cells"/>` : ''}</g>`;
const mirror = (inner) => `<g transform="translate(1242 0) scale(-1 1)">${inner}</g>`;
// 幅の違う光を重ねて、縁をやわらかくする
const beam = Array.from({ length: 14 }, (_, i) => i * 7).map((n) => `<path d="M${330 + n / 3},470L${70 + n},${150 - n}L${430 - n},${20 + n / 2}L${520 - n / 3},300Z"/>`).join('');

export const LAMPS = ['tail', 'brake', 'head', 'high', 'left', 'right', 'back'];

export function buildCar(svg) {
  svg.setAttribute('viewBox', VIEW);
  svg.setAttribute('role', 'img');
  svg.classList.add('car');
  const id = `car-half-${Math.random().toString(36).slice(2, 8)}`;
  const both = light('tail', TAIL, 22) + light('back', BACK, 44) + light('brake', BRAKE, 52);
  const unlit = `<path d="${TAIL.join('')}" fill="#5d1519"/><path d="${BRAKE[0]}" fill="#34383e"/><path d="${BACK[0]}" fill="#7b848f"/>`;
  svg.innerHTML = `<defs>
    <linearGradient id="car-body" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#fff"/><stop offset=".45" stop-color="#f1f4f7"/><stop offset=".75" stop-color="#d9dfe5"/><stop offset="1" stop-color="#a9b2bd"/></linearGradient>
    <linearGradient id="car-glass" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#2b323b"/><stop offset="1" stop-color="#5b6673"/></linearGradient>
    <linearGradient id="car-metal" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#c9d0d7"/><stop offset="1" stop-color="#6d757f"/></linearGradient>
    <linearGradient id="car-beam" gradientUnits="userSpaceOnUse" x1="400" y1="420" x2="230" y2="60"><stop offset="0" stop-color="#fffbe6" stop-opacity=".14"/><stop offset="1" stop-color="#fffbe6" stop-opacity="0"/></linearGradient>
    <linearGradient id="car-high" gradientUnits="userSpaceOnUse" x1="400" y1="420" x2="250" y2="40"><stop offset="0" stop-color="#d6e8ff" stop-opacity=".28"/><stop offset="1" stop-color="#8fc0ff" stop-opacity="0"/></linearGradient>
  </defs>
  <g class="car-light head" fill="url(#car-beam)">${beam}${mirror(beam)}</g>
  <g class="car-light high" fill="url(#car-high)">${beam}${mirror(beam)}</g>
  ${half(id)}<use href="#${id}" transform="translate(1242 0) scale(-1 1)"/>
  <path d="M610,143.5H632V198H610Z" fill="#0b0d10"/><rect x="610" y="197" width="22" height="90" fill="url(#car-glass)"/>
  <path d="M611,124L618,99H624L631,124Z" fill="#59626d"/>
  <path d="M628,266Q640,262 700,265L802,276L800,280L700,277L650,284H630Q624,276 628,266Z" fill="#050607"/>
  <path d="M612,304H650L646,329H616Z" transform="translate(-10 0)" fill="#c3cad2" stroke="#7d8793" stroke-width="3"/>
  <rect x="552" y="379" width="138" height="70" rx="5" fill="#f7f8f9" stroke="#77818d" stroke-width="3"/>
  <path d="M552,152H690" stroke="#5a1113" stroke-width="8"/>
  ${unlit}${mirror(unlit)}${both}${mirror(both)}${light('brake', TOP, 40)}
  ${light('left', TURN, 52)}${mirror(light('right', TURN, 52))}`;
  return {
    // 例: set({ tail: true, brake: false }) 。省略したランプは消灯
    set(on) {
      for (const name of LAMPS) svg.classList.toggle(`on-${name}`, !!on[name]);
    },
  };
}
