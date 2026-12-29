// 地図に出す信号の印（横型。左から青・黄・赤）。2倍の細かさで描く
export function signalIcon() {
  const c = Object.assign(document.createElement('canvas'), { width: 52, height: 24 }), g = c.getContext('2d');
  g.fillStyle = '#1b222c';
  g.strokeStyle = '#ffffff';
  g.lineWidth = 3;
  g.beginPath();
  g.arc(12, 12, 10, Math.PI / 2, Math.PI * 1.5);
  g.arc(40, 12, 10, -Math.PI / 2, Math.PI / 2);
  g.closePath();
  g.fill();
  g.stroke();
  ['#19c98a', '#ffc933', '#ff4b3e'].forEach((color, i) => { g.fillStyle = color; g.beginPath(); g.arc(12 + i * 14, 12, 5.5, 0, Math.PI * 2); g.fill(); });
  return g.getImageData(0, 0, 52, 24);
}
