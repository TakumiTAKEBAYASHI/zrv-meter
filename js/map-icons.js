// 地図に出す印。画面の2倍の細かさで描く
const canvas = (width, height) => Object.assign(document.createElement('canvas'), { width, height }).getContext('2d');

// 信号（横型。左から青・黄・赤）
function signal() {
  const g = canvas(52, 24);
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

// 店。色の付いた四角に、白い絵（22×22の枠）
function shop(color, draw) {
  const g = canvas(44, 44);
  g.scale(2, 2);
  g.beginPath();
  if (g.roundRect) g.roundRect(1, 1, 20, 20, 5); else g.rect(1, 1, 20, 20);
  g.fillStyle = color;
  g.fill();
  g.strokeStyle = '#ffffff';
  g.lineWidth = 1.5;
  g.stroke();
  g.fillStyle = '#ffffff';
  draw(g);
  return g.getImageData(0, 0, 44, 44);
}
const PUMP = 'M5.5,16.5V6.5Q5.5,5 7,5H11Q12.5,5 12.5,6.5V16.5ZM7.2,6.8V10H10.8V6.8Z', HOSE = 'M12.5,11H14V14.2Q14,15.4 15.1,15.4Q16.2,15.4 16.2,14.2V8.6L14.2,6.4';
const STORE = 'M5,5.5H17L18,9.5H4ZM5,10.5H17V16.5H13.8V12.3H10.8V16.5H5ZM6.4,12.3V14.3H9.4V12.3Z';

export const mapIcons = () => ({
  signal: signal(),
  fuel: shop('#d9480f', (g) => { g.fill(new Path2D(PUMP), 'evenodd'); g.lineWidth = 1.3; g.stroke(new Path2D(HOSE)); }),
  store: shop('#0a7d5a', (g) => g.fill(new Path2D(STORE), 'evenodd')),
});
