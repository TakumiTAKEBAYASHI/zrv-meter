// GPS・車速・iPhoneの回転センサーを組み合わせて、走った道を推定する（カーナビの自律航法と同じ考え方）。
// 記録が全部そろってから計算するので、トンネルは入口と出口の両方に合わせられる。
// 拡張カルマンフィルタ＋後ろ向きの平滑化。状態 = [東m, 北m, 進行方向rad, 回転センサーのずれrad/s, 車速の倍率]
const STEP = 500; // ms
const M = 111320, RAD = Math.PI / 180, N = 5;
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const mat = (f) => Array.from({ length: N }, (_, i) => Array.from({ length: N }, (_, j) => f(i, j)));
const mul = (a, b) => mat((i, j) => { let s = 0; for (let k = 0; k < N; k++) s += a[i][k] * b[k][j]; return s; });
const flip = (a) => mat((i, j) => a[j][i]);
function inverse(m) {
  const a = m.map((r, i) => [...r, ...r.map((_, j) => (i === j ? 1 : 0))]);
  for (let i = 0; i < N; i++) {
    let p = i;
    for (let k = i + 1; k < N; k++) if (Math.abs(a[k][i]) > Math.abs(a[p][i])) p = k;
    [a[i], a[p]] = [a[p], a[i]];
    const d = a[i][i];
    for (let j = 0; j < 2 * N; j++) a[i][j] /= d;
    for (let k = 0; k < N; k++) if (k !== i && a[k][i]) { const f = a[k][i]; for (let j = 0; j < 2 * N; j++) a[k][j] -= f * a[i][j]; }
  }
  return a.map((r) => r.slice(N));
}

// 時刻順の [t, 値] を、t の値に直す関数。間が gap より空いていたら null
function sampler(list, gap) {
  let i = 0;
  return (t) => {
    while (i > 0 && list[i][0] > t) i--;
    while (i + 1 < list.length && list[i + 1][0] <= t) i++;
    const a = list[i], b = list[i + 1];
    if (!a || t < a[0]) return a && a[0] - t < gap ? a[1] : null;
    if (!b) return t - a[0] < gap ? a[1] : null;
    return b[0] - a[0] > gap ? (t - a[0] < gap / 2 ? a[1] : null) : a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]);
  };
}
const integral = (list) => { let s = 0; return list.map((r, i) => { const dt = i ? r[0] - list[i - 1][0] : 0; if (dt < 1000) s += (r[1] * dt) / 1000; return [r[0], s]; }); };

// 回転センサーの軸の並びと符号はブラウザで違うので、GPSの進行方向の変化と比べて決める。合わなければ null
export function turnAxis(turns, fixes, speed) {
  if (turns.length < 50) return null;
  const course = [];
  for (let i = 0; i + 2 < fixes.length; i++) {
    const a = fixes[i], b = fixes[i + 2], d = Math.hypot(b.e - a.e, b.n - a.n);
    if (b.t - a.t < 5000 && d > 15 && Math.max(a.acc, b.acc) < 20) course.push([(a.t + b.t) / 2, Math.atan2(b.e - a.e, b.n - a.n)]);
  }
  let best = null;
  for (const k of [2, 3]) {
    const still = turns.filter((r) => speed(r[0]) === 0).map((r) => r[k]).sort((a, b) => a - b);
    const bias = still.length > 20 ? still[still.length >> 1] : 0;
    const sum = sampler(integral(turns.map((r) => [r[0], (r[k] - bias) * RAD])), 1000);
    // 測位の飛びに引きずられないよう、1組あたりのずれには上限を設ける
    const cost = (a) => Math.min(a * a, 0.25);
    let turned = 0, plus = 0, minus = 0;
    for (let i = 0, j = 0; i < course.length; i++) {
      while (j < course.length && course[j][0] < course[i][0] + 4000) j++;
      if (!course[j] || course[j][0] > course[i][0] + 6000) continue;
      const p = sum(course[i][0]), q = sum(course[j][0]);
      if (p == null || q == null) continue;
      const x = q - p, y = wrap(course[j][1] - course[i][1]);
      turned += cost(y); plus += cost(wrap(y - x)); minus += cost(wrap(y + x));
    }
    // 曲がった量のうち、センサーで説明できた割合
    const score = 1 - Math.min(plus, minus) / (turned || 1);
    if (turned > 0.5 && score > 0.4 && !(best?.score > score)) best = { score, k, bias, sign: plus < minus ? 1 : -1 };
  }
  return best;
}
export function calibrateTurn(turns, fixes, speed) {
  const best = turnAxis(turns, fixes, speed);
  return best && turns.map((r) => [r[0], (r[best.k] - best.bias) * RAD * best.sign]);
}

function smooth(grid, fixes, gyro, start) {
  let x = start.x, P = mat((i, j) => (i === j ? [1e4, 1e4, gyro ? 0.25 : 1, gyro ? 1e-4 : 1e-8, 2.5e-3][i] : 0));
  const log = [];
  let f = 0;
  grid.forEach(({ t, v, w, blind }, k) => {
    let F = null, xp = x, Pp = P;
    if (k) {
      const dt = (t - grid[k - 1].t) / 1000;
      const mid = x[2] + ((w - x[3]) * dt) / 2, s = Math.sin(mid), c = Math.cos(mid), go = v * x[4] * dt;
      xp = [x[0] + go * s, x[1] + go * c, x[2] + (w - x[3]) * dt, x[3], x[4]];
      F = mat((i, j) => (i === j ? 1 : 0));
      F[0][2] = go * c; F[1][2] = -go * s; F[0][4] = v * dt * s; F[1][4] = v * dt * c; F[2][3] = -dt;
      const pos = (blind ? 100 : 0.05 * Math.min(1, v) + 1e-4) * dt;
      const turn = (gyro ? 1e-4 : 0.09 * Math.min(1, v / 3) + 1e-6) * dt;
      const Q = [pos, pos, turn, gyro ? 1e-8 * dt : 1e-12, 1e-7 * dt];
      Pp = mul(mul(F, P), flip(F)).map((r, i) => r.map((n, j) => n + (i === j ? Q[i] : 0)));
    }
    x = xp; P = Pp;
    for (; f < fixes.length && fixes[f].t <= t + STEP / 2; f++) {
      const z = fixes[f];
      // 測位の誤差は続けて同じ向きに出やすいので、申告より大きめに見る。止まっている間は特に
      let R = (Math.max(4, z.acc) * (v < 0.3 ? 5 : 2)) ** 2;
      const lead = (z.t - t) / 1000; // 測位と計算の時刻の差
      const e = z.e - v * x[4] * Math.sin(x[2]) * lead - x[0], n = z.n - v * x[4] * Math.cos(x[2]) * lead - x[1];
      const far = (e * e + n * n) / ((P[0][0] + P[1][1]) / 2 + R);
      if (far > 5) R *= (far / 5) ** 2; // 車の動きと合わない測位（ビルの反射など）は軽く扱う
      const a = P[0][0] + R, b = P[0][1], d = P[1][1] + R, det = a * d - b * b;
      const K = P.map((r) => [(r[0] * d - r[1] * b) / det, (r[1] * a - r[0] * b) / det]);
      x = x.map((q, i) => q + K[i][0] * e + K[i][1] * n);
      const old = P;
      P = mat((i, j) => old[i][j] - K[i][0] * old[0][j] - K[i][1] * old[1][j]);
      P = mat((i, j) => (P[i][j] + P[j][i]) / 2);
    }
    log.push({ F, xp, Pp, x, P });
  });
  const out = [log.at(-1).x]; // 後ろから順に入れ、最後に並べ直す
  for (let k = log.length - 2; k >= 0; k--) {
    const next = log[k + 1], G = mul(mul(log[k].P, flip(next.F)), inverse(next.Pp));
    const d = out.at(-1).map((q, i) => q - next.xp[i]);
    out.push(log[k].x.map((q, i) => q + G[i].reduce((s, g, j) => s + g * d[j], 0)));
  }
  return out.reverse();
}

// places: [t,'p',緯度,経度,誤差m]、speeds: [t,PID,km/h]、turns: [t,'y',度/秒,度/秒]（軸の並び2通り）
// 戻り値: { places: 補正後の位置（1秒ごと）, gyro: 回転センサーを使えたか }。計算できなければ null
export function fuse(places, speeds, turns) {
  const usable = places.filter((p) => !(p[4] > 200));
  if (usable.length < 5 || speeds.length < 5) return null;
  const [, , lat0, lon0] = usable[0], east = M * Math.cos(lat0 * RAD);
  const all = usable.map((p) => ({ t: p[0], e: (p[3] - lon0) * east, n: (p[2] - lat0) * M, acc: p[4] ?? 10 }));
  const speed = sampler(speeds.map((r) => [r[0], r[2] / 3.6]), 3000);
  const gyro = calibrateTurn(turns, all, speed);
  const rate = gyro && sampler(gyro, 1000);
  // 記録が途切れたところ（別のアプリを使ったなど）で分けて計算する
  const parts = [];
  let part = null, seen = -Infinity;
  const end = Math.max(speeds.at(-1)[0], usable.at(-1)[0]);
  for (let t = Math.min(speeds[0][0], usable[0][0]); t <= end; t += STEP) {
    const v = speed(t);
    if (v != null) seen = t;
    if (t - seen > 10000) { part = null; continue; }
    if (!part) parts.push(part = []);
    part.push({ t, v: v ?? part.at(-1)?.v ?? 0, blind: v == null, w: rate?.(t) ?? 0 });
  }
  const out = [];
  for (const grid of parts) {
    const fixes = all.filter((z) => z.t >= grid[0].t && z.t <= grid.at(-1).t);
    const raw = () => usable.filter((p) => p[0] >= grid[0].t && p[0] <= grid.at(-1).t && !(p[4] > 100));
    if (fixes.length < 5) { out.push(...raw()); continue; }
    // 最初の進行方向: はっきり動いた区間の向きから、そこまでに曲がった分を戻す
    let head = 0;
    for (let i = 0; i + 1 < fixes.length; i++) {
      const b = fixes.find((z) => z.t > fixes[i].t && Math.hypot(z.e - fixes[i].e, z.n - fixes[i].n) > Math.max(20, 2 * z.acc));
      if (!b || b.t - fixes[i].t > 15000) continue;
      head = Math.atan2(b.e - fixes[i].e, b.n - fixes[i].n);
      for (const g of grid) if (g.t < (fixes[i].t + b.t) / 2) head -= (g.w * STEP) / 1000;
      break;
    }
    let path = smooth(grid, fixes, !!gyro, { x: [fixes[0].e, fixes[0].n, head, 0, 1] });
    path = smooth(grid, fixes, !!gyro, { x: [fixes[0].e, fixes[0].n, path[0][2], path[0][3], 1] });
    // 精度の良い測位から離れすぎたら、計算がうまくいっていないので使わない
    const gaps = fixes.filter((z) => z.acc <= 15).map((z) => { const p = path[Math.min(path.length - 1, Math.round((z.t - grid[0].t) / STEP))]; return Math.hypot(p[0] - z.e, p[1] - z.n); }).sort((a, b) => a - b);
    if (path.some((p) => !p.every(Number.isFinite)) || gaps[gaps.length >> 1] > 25) { out.push(...raw()); continue; }
    // 回転センサーがないと曲がり方が分からないので、測位のない間は、車速に合わせて前後をまっすぐつなぐ
    if (!gyro) {
      fixes.forEach((b, i) => {
        const a = fixes[i - 1];
        if (!a || b.t - a.t < 5000) return;
        const [from, to] = [a, b].map((z) => Math.min(path.length - 1, Math.round((z.t - grid[0].t) / STEP)));
        const [p, q] = [path[from], path[to]];
        let total = 0, gone = 0;
        for (let k = from + 1; k <= to; k++) total += grid[k].v;
        for (let k = from + 1; k < to; k++) {
          gone += grid[k].v;
          const f = total ? gone / total : 0;
          path[k] = [p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, p[2], 0, 1];
        }
      });
    }
    path.forEach((p, i) => { if (i % 2 === 0) out.push([grid[i].t, 'p', lat0 + p[1] / M, lon0 + p[0] / east, 0]); });
  }
  return { places: out, gyro: !!gyro };
}
