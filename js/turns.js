// 曲がり角の案内。openrouteservice の案内（steps）を、次に曲がる場所・向き・道の名前に直す
const D = Math.PI / 180;
// 番号ごとの言い方と、矢印の向き（度。右が＋）。11（出発）・6（道なり）・8（ロータリーを出る）は案内しない
const TURNS = {
  0: ['左折', -90], 1: ['右折', 90], 2: ['左後方へ', -135], 3: ['右後方へ', 135], 4: ['斜め左へ', -45], 5: ['斜め右へ', 45],
  7: ['ロータリー', 'round'], 9: ['Uターン', 'back'], 10: ['目的地', 'goal'], 12: ['左側へ', -25], 13: ['右側へ', 25],
};
const SOON_M = 150; // 次の案内からこの距離までに、もう一度曲がるなら一緒に知らせる
// 曲がり角の150m手前か10秒前の、早いほうから目立たせる
export const isNear = (m, kmh) => m < Math.max(150, ((kmh ?? 0) / 3.6) * 10);

// run: 道の始点からの距離。steps の way_points[0] が曲がる場所、name はそこから入る道
// points があれば、曲がる場所 spot: [経度, 緯度] も付ける
export function turnsFrom(steps, run, points) {
  return (steps ?? []).filter((s) => TURNS[s.type] && run[s.way_points?.[0]] != null).map((s) => {
    const [text, shape] = TURNS[s.type];
    const name = (s.name ?? '').trim();
    return { at: run[s.way_points[0]], spot: points?.[s.way_points[0]], shape, text: s.type === 7 && s.exit_number ? `${text} ${s.exit_number}番目の出口` : text, name: s.type === 10 || name === '-' ? '' : name };
  });
}

// gone: 始点から進んだ距離。通り過ぎていない最初の案内
export function nextTurn(turns, gone) {
  const i = turns.findIndex((t) => t.at > gone);
  if (i < 0) return null;
  const then = turns[i + 1];
  return { ...turns[i], m: turns[i].at - gone, then: then && then.at - turns[i].at < SOON_M ? then.text : '' };
}

export const turnDistance = (m) => (m >= 975 ? `${(m / 1000).toFixed(1)}km` : `${m >= 300 ? Math.round(m / 50) * 50 : Math.max(10, Math.round(m / 10) * 10)}m`);

// 矢印の線（-12〜12 の枠）
export function turnPath(shape) {
  if (shape === 'goal') return 'M-5,11V-10M-5,-9H8L4,-4.5L8,0H-5';
  if (shape === 'back') return 'M-6,11V-3A6,6 0 0 1 6,-3V7M1.5,2.5L6,7.5L10.5,2.5'; // 左側通行なので右へ回る
  if (shape === 'round') return 'M0,11V6A6,6 0 1 1 6,0M1.8,-3.5L6,1L10,-3.5'; // 日本は時計回り
  const a = shape * D, sharp = Math.abs(shape) > 100;
  const from = [Math.abs(shape) < 40 ? 0 : -Math.sign(shape) * (sharp ? 6.5 : 5), sharp ? -9 : Math.abs(shape) > 80 ? -3 : 1];
  const length = sharp ? 19 : Math.abs(shape) > 80 ? 14 : 13;
  const p = (r, turn = 0, base = from) => [base[0] + r * Math.sin(a + turn * D), base[1] - r * Math.cos(a + turn * D)];
  const tip = p(length), f = (q) => q.map((n) => n.toFixed(1)).join(',');
  const bend = 4.5; // 曲がるところの丸み
  return `M${from[0]},11V${from[1] + bend}Q${from[0]},${from[1]} ${f(p(bend))}L${f(tip)}M${f(p(6.5, 140, tip))}L${f(tip)}L${f(p(6.5, -140, tip))}`;
}

// 車線の矢印の線（横 -9〜9、縦 -12〜12 の枠）。deg: 向き
export function lanePath(deg) {
  if (Math.abs(deg) === 180) return 'M-4,11V-3A4,4 0 0 1 4,-3V5M0.5,1.5L4,5.5L7.5,1.5';
  const a = deg * D, wide = Math.abs(deg), y = wide > 100 ? -6 : wide > 60 ? -3 : 1, length = wide > 60 ? 8.5 : 12, bend = 4;
  const p = (r, turn = 0, base = [0, y]) => [base[0] + r * Math.sin(a + turn * D), base[1] - r * Math.cos(a + turn * D)];
  const tip = p(length), f = (q) => q.map((n) => n.toFixed(1)).join(',');
  return `M0,11V${y + bend}Q0,${y} ${f(p(bend))}L${f(tip)}M${f(p(5, 138, tip))}L${f(tip)}L${f(p(5, -138, tip))}`;
}
