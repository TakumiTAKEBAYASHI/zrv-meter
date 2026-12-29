// すべての点が、余白を除いた枠に入る中心と縮尺（真上から・北が上）
const Y = (lat) => { const s = Math.sin((lat * Math.PI) / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
const back = (y) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

// width, height: 余白を除いた大きさ（px）
export function fit(points, width, height, [min, max]) {
  const xs = points.map((p) => p.lon / 360), ys = points.map((p) => Y(p.lat));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const zoom = Math.log2(Math.min(Math.max(40, width) / Math.max(1e-9, x1 - x0), Math.max(40, height) / Math.max(1e-9, y1 - y0)) / 512);
  return { lon: ((x0 + x1) / 2) * 360, lat: back((y0 + y1) / 2), zoom: Math.max(min, Math.min(max, zoom)) };
}

// 写す場所。候補が遠くに固まっているときは、見分けられるように、自車を入れず候補だけにする
export function scene(here, picks) {
  const far = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos((a.lat * Math.PI) / 180)) * 111320;
  const near = Math.min(...picks.map((p) => far(here, p))), wide = Math.max(...picks.map((p) => far(picks[0], p)));
  return near > 10000 && near > wide * 3 ? picks : [here, ...picks];
}

// 近くて重なるピンを、根元はそのままで左右に開く角度（度）。points: [{ x, y } か null]
export function leans(points, near = 42) {
  const out = points.map(() => 0), left = new Set(points.keys());
  for (const i of points.keys()) {
    if (!left.has(i) || !points[i]) continue;
    const group = [i];
    left.delete(i);
    for (const a of group) for (const b of [...left]) if (points[b] && Math.hypot(points[a].x - points[b].x, points[a].y - points[b].y) < near) { group.push(b); left.delete(b); }
    group.sort((a, b) => points[a].x - points[b].x || a - b);
    const step = group.length > 2 ? 58 : 72;
    group.forEach((p, k) => { out[p] = (k - (group.length - 1) / 2) * step; });
  }
  return out;
}
