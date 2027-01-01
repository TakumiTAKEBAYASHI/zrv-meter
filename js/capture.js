// 今の画面を画像にする。表示中の文字・背景・図を canvas に描き直す（iPhoneのスクリーンショット機能は使わない）
const SCALE = 2;
const PAD = 12;
const SVG_STYLES = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linejoin', 'stroke-linecap', 'stroke-dasharray', 'stroke-dashoffset', 'opacity', 'visibility', 'display', 'font-size', 'font-weight', 'font-family', 'font-style', 'text-anchor', 'transform', 'transform-origin', 'transform-box', 'font-variant-numeric', 'letter-spacing', 'paint-order'];

async function drawSvg(ctx, svg, box) {
  const copy = svg.cloneNode(true);
  const from = svg.querySelectorAll('*'), to = copy.querySelectorAll('*');
  from.forEach((node, i) => {
    const css = getComputedStyle(node);
    if (node.tagName === 'stop') to[i].setAttribute('style', `stop-color:${css.stopColor}`); // 線の色は css で変わる
    if (node.closest('defs')) return;
    to[i].setAttribute('style', SVG_STYLES.map((k) => `${k}:${css.getPropertyValue(k)}`).join(';')
      .replace(/url\("?[^")]*#([^")]+)"?\)/g, 'url(#$1)'));
  });
  copy.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  copy.setAttribute('width', box.width);
  copy.setAttribute('height', box.height);
  // 枠の外にはみ出して描くもの（円のデザイン）は、余白の分まで残す
  const more = getComputedStyle(svg).overflow === 'visible' ? PAD : 0, w = box.width + more * 2, h = box.height + more * 2;
  const outer = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ width: w * SCALE, height: h * SCALE, viewBox: `0 0 ${w} ${h}` })) outer.setAttribute(k, v);
  copy.setAttribute('x', more);
  copy.setAttribute('y', more);
  if (more) copy.setAttribute('style', 'overflow:visible');
  outer.append(copy);
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(outer))}`;
  await image.decode();
  if (svg.querySelector('image[href]')) await new Promise((done) => setTimeout(done, 200)); // Safari は、中に含む画像の準備を待たない
  ctx.drawImage(image, box.x - more, box.y - more, w, h);
}

function drawText(ctx, node, css, dx, dy) {
  const range = document.createRange();
  const text = node.data;
  ctx.font = `${css.fontWeight} ${css.fontSize} ${css.fontFamily}`;
  ctx.fillStyle = css.color;
  ctx.textBaseline = 'middle';
  let line = '', rect = null;
  const flush = () => { if (line.trim()) ctx.fillText(line, rect.left + dx, rect.top + rect.height / 2 + dy); line = ''; };
  for (let i = 0; i < text.length; i++) { // 折り返した行ごとに描く
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    const r = range.getClientRects()[0];
    if (!r || !r.width) continue;
    if (rect && Math.abs(r.top - rect.top) > 3) flush();
    if (!line) rect = r;
    line += text[i];
  }
  flush();
}

async function draw(ctx, node, dx, dy) {
  if (node.nodeType === 3) { drawText(ctx, node, getComputedStyle(node.parentElement), dx, dy); return; }
  if (node.nodeType !== 1 || node.hasAttribute('data-no-capture')) return;
  const css = getComputedStyle(node), r = node.getBoundingClientRect();
  if (css.display === 'none' || css.visibility === 'hidden') return;
  const box = { x: r.left + dx, y: r.top + dy, width: r.width, height: r.height };
  if (node.tagName.toLowerCase() === 'svg') { await drawSvg(ctx, node, box); return; }
  if (node.tagName === 'CANVAS') { node.repaint?.(); if (node.width) ctx.drawImage(node, box.x, box.y, box.width, box.height); return; }
  if (!/^(rgba\(.*, 0\)|transparent)$/.test(css.backgroundColor) && r.width && r.height) {
    ctx.fillStyle = css.backgroundColor;
    ctx.beginPath();
    ctx.roundRect(box.x, box.y, box.width, box.height, Math.min(parseFloat(css.borderTopLeftRadius) || 0, box.width / 2, box.height / 2));
    ctx.fill();
  }
  for (const child of node.childNodes) await draw(ctx, child, dx, dy);
}

// element の画像（PNG）を返す。title は上に入れる文字
export async function capture(element, title) {
  const r = element.getBoundingClientRect();
  const head = 28;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(r.width + PAD * 2) * SCALE;
  canvas.height = Math.ceil(r.height + PAD * 2 + head) * SCALE;
  const ctx = canvas.getContext('2d');
  ctx.scale(SCALE, SCALE);
  const page = getComputedStyle(document.body);
  ctx.fillStyle = page.backgroundColor;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = `13px ${page.fontFamily}`;
  ctx.fillStyle = page.color;
  ctx.textBaseline = 'middle';
  ctx.fillText(title, PAD, PAD + head / 2 - 4);
  await draw(ctx, element, PAD - r.left, PAD + head - r.top);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('画像を作れませんでした');
  return { blob, src: canvas.toDataURL('image/png') };
}
