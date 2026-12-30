// What is drawn over the land: the crosses of the grid, what players marked on the server's own map, thin lines from the
// machine one looks at to what is close to it, rulers along two edges, and lines to its coordinates on them.
export const RULER = 24; // pixels
const [SIGNAL, INK] = ['#fffa00', '#191919'];
const nice = (rough) => { const ten = 10 ** Math.floor(Math.log10(rough)); return ten * [1, 2, 5, 10].find((n) => n * ten >= rough); };
export const hits = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];
/** The largest round number of blocks that takes at most this many pixels. */
export const lengthOf = (pixels, s) => { const ten = 10 ** Math.floor(Math.log10(pixels / s)); return ten * [5, 2, 1].find((n) => n * ten * s <= pixels); };

const INKED = 'rgb(25 25 25 / .6)';
const TAG = 18; // pixels a name with a distance is high
const TYPE = "Oxanium, 'PingFang SC', 'Microsoft YaHei', 'Noto Sans SC', sans-serif";
/** The line from `a` to `b` as far as it runs inside the frame, or null. */
export function clip([ax, ay], [bx, by], [left, top, right, bottom]) {
  let [from, to] = [0, 1];
  for (const [p, d, low, high] of [[ax, bx - ax, left, right], [ay, by - ay, top, bottom]]) {
    if (!d) { if (p < low || p > high) return null; continue; }
    const [t, u] = [(low - p) / d, (high - p) / d];
    from = Math.max(from, Math.min(t, u));
    to = Math.min(to, Math.max(t, u));
  }
  return from < to ? [[ax + (bx - ax) * from, ay + (by - ay) * from], [ax + (bx - ax) * to, ay + (by - ay) * to]] : null;
}
/**
 * Thin lines from one place to those close to it: whole ones to machines, dotted ones to landmarks. `reach` is how far
 * they have grown. What is out of sight gets a line to the edge, with its name there. Gives back what is still to be
 * written, as the lines must lie under all names: each with a function from its width to where it may stand.
 */
function connect(pen, { from, to, reach }, px, py, frame, edges, taken) {
  const a = [px(from.x), py(from.z)];
  if (a[0] < frame[0] || a[1] < frame[1] || a[0] > frame[2] || a[1] > frame[3]) return [];
  const words = [];
  for (const one of to) {
    const b = [px(one.x), py(one.z)];
    const long = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (long < 26) continue; // they stand together on this scale
    const [ux, uy] = [(b[0] - a[0]) / long, (b[1] - a[1]) / long];
    const inside = b[0] > frame[0] && b[1] > frame[1] && b[0] < frame[2] && b[1] < frame[3];
    if (!inside && !edges) continue;
    const end = inside ? [b[0] - ux * 9, b[1] - uy * 9] : clip(a, b, frame)[1];
    const start = [a[0] + ux * 11, a[1] + uy * 11];
    const tip = [start[0] + (end[0] - start[0]) * reach, start[1] + (end[1] - start[1]) * reach];
    pen.beginPath();
    pen.moveTo(...start);
    pen.lineTo(...tip);
    pen.strokeStyle = INKED;
    pen.lineWidth = 3;
    pen.stroke();
    if (one.landmark) pen.setLineDash([2, 3]);
    pen.strokeStyle = '#fffff2';
    pen.lineWidth = 1;
    pen.stroke();
    pen.setLineDash([]);
    if (reach < 1) continue;
    if (inside) { // a small frame around where it ends
      for (const [colour, width] of [[INKED, 3], ['#fffff2', 1]]) { pen.strokeStyle = colour; pen.lineWidth = width; pen.strokeRect(Math.round(b[0]) - 8.5, Math.round(b[1]) - 8.5, 17, 17); }
      taken.push([b[0] - 9, b[1] - 9, b[0] + 9, b[1] + 9]);
    }
    const far = `${one.far} 格`;
    const middle = ([x, y]) => (wide) => [x - wide / 2, y - TAG / 2];
    const along = (t) => middle([start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t]);
    const [x, y] = b;
    if (inside && one.named) words.push({ text: far, spots: [along(0.5), along(0.36), along(0.64)] }); // the pin has its name
    else if (inside) words.push({ text: `${one.name}　${far}`, name: one.name, spots: [() => [x + 12, y - TAG / 2], (wide) => [x - 12 - wide, y - TAG / 2], (wide) => [x - wide / 2, y + 12], (wide) => [x - wide / 2, y - 12 - TAG], ...[y - 12 - TAG, y + 12].flatMap((level) => [(wide) => [Math.min(x - 9, frame[2] - wide), level], (wide) => [Math.max(x + 9 - wide, frame[0]), level]])] });
    else words.push({ text: `${one.name}　${far}`, spots: [0, 46, 92, 150].map((back) => (wide) => {
      const own = Math.min(wide / 2 / Math.max(Math.abs(ux), 1e-3), TAG / 2 / Math.max(Math.abs(uy), 1e-3)) + back; // so far from the edge that it just lies on the map
      return own < long - 30 ? middle([end[0] - ux * own, end[1] - uy * own])(wide) : [-1, -1];
    }) });
  }
  return words;
}

/**
 * `others` are machines of this world that have no pin just now, `picked` is where the chosen one stands. `taken` are
 * the places already covered by pins; names that would lie under them are left out. `near` is { from, to, reach }: the
 * machine one looks at, what is close to it with how `far` that is, and how much of the lines to it is drawn.
 */
export function drawChart(pen, ratio, [w, h], { x, z, s }, { places, others, picked, rulers, taken, near }) {
  const px = (v) => (v - x) * s + w / 2;
  const py = (v) => (v - z) * s + h / 2;
  const sharp = (v) => Math.round(v * ratio) / ratio + 0.5 / ratio;
  const [right, bottom] = rulers ? [w - RULER, h - RULER] : [w, h];
  const step = nice(120 / s);
  const each = (middle, pixels, by, act) => { for (let v = Math.ceil((middle - pixels / 2 / s) / by) * by; v < middle + pixels / 2 / s; v += by) act(v); };
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  pen.lineCap = 'butt';
  pen.lineJoin = 'miter';

  pen.beginPath();
  each(x, w, step, (gx) => each(z, h, step, (gz) => { const [cx, cy] = [sharp(px(gx)), sharp(py(gz))]; pen.moveTo(cx - 4, cy); pen.lineTo(cx + 5, cy); pen.moveTo(cx, cy - 4); pen.lineTo(cx, cy + 5); }));
  pen.strokeStyle = 'rgb(25 25 25 / .38)';
  pen.lineWidth = 3;
  pen.stroke();
  pen.strokeStyle = 'rgb(255 255 245 / .75)';
  pen.lineWidth = 1;
  pen.stroke();

  const spot = picked && [px(picked.x), py(picked.z)];
  const seen = rulers && spot && spot[0] > 0 && spot[1] > 0 && spot[0] < right && spot[1] < bottom;
  if (seen) taken.push([spot[0] - 3, spot[1], spot[0] + 3, bottom], [spot[0], spot[1] - 3, right, spot[1] + 3]);
  const names = [];
  for (const { kind, name, points } of places) {
    const line = points.map(([a, b]) => [px(a), py(b)]);
    if (!line.some(([a, b]) => a > -200 && b > -200 && a < w + 200 && b < h + 200)) continue;
    pen.beginPath();
    if (kind === 'landmark') {
      const [a, b] = line[0].map(Math.round);
      pen.moveTo(a, b - 4); pen.lineTo(a + 4, b); pen.lineTo(a, b + 4); pen.lineTo(a - 4, b); pen.closePath();
      pen.fillStyle = INK;
      pen.fill();
      pen.strokeStyle = '#dfe6e8';
      pen.lineWidth = 1.25;
      pen.stroke();
      names.push([a, b, name]);
      continue;
    }
    line.forEach((p, i) => (i ? pen.lineTo(...p) : pen.moveTo(...p)));
    if (kind === 'area') { pen.closePath(); pen.fillStyle = 'rgb(244 246 246 / .07)'; pen.fill(); }
    pen.strokeStyle = 'rgb(25 25 25 / .72)';
    pen.lineWidth = kind === 'area' ? 2.5 : 3.5;
    pen.stroke();
    pen.strokeStyle = kind === 'area' ? 'rgb(223 230 232 / .6)' : 'rgb(223 230 232 / .5)';
    pen.lineWidth = kind === 'area' ? 1 : 1.5;
    pen.stroke();
  }
  pen.fillStyle = INK;
  pen.strokeStyle = '#f4f3ea';
  pen.lineWidth = 1.5;
  for (const m of others) { const [a, b] = [Math.round(px(m.x)), Math.round(py(m.z))]; pen.fillRect(a - 3, b - 3, 6, 6); pen.strokeRect(a - 3, b - 3, 6, 6); }
  const words = near ? connect(pen, near, px, py, [6, 6, right - 6, bottom - 6], rulers, taken) : [];
  pen.textAlign = 'left';
  pen.textBaseline = 'middle';
  const free = (box) => box[0] >= 0 && box[1] >= 0 && box[2] <= right && box[3] <= bottom && !taken.some((r) => hits(r, box));
  pen.font = `500 12px ${TYPE}`;
  for (const { text, spots } of words) {
    const wide = Math.ceil(pen.measureText(text).width) + 14;
    const box = spots.map((spot) => spot(wide).map(Math.round)).map(([a, b]) => [a, b, a + wide, b + TAG]).find(free);
    if (!box) continue;
    taken.push(box);
    pen.fillStyle = INK;
    pen.fillRect(box[0], box[1], wide, TAG);
    pen.fillStyle = '#fcfbef';
    pen.fillText(text, box[0] + 7, box[1] + TAG / 2 + 0.5);
  }
  const told = new Set(words.map((one) => one.name));
  pen.font = `400 12px ${TYPE}`;
  for (const [a, b, name] of names) {
    const box = [a + 8, b - 8, a + 14 + pen.measureText(name).width, b + 8];
    if (told.has(name) || !free(box)) continue;
    taken.push(box);
    pen.strokeStyle = INK;
    pen.lineWidth = 3.5;
    pen.lineJoin = 'round';
    pen.strokeText(name, a + 10, b + 0.5);
    pen.fillStyle = '#fcfbef';
    pen.fillText(name, a + 10, b + 0.5);
  }
  if (!rulers) return;

  if (seen) {
    pen.beginPath();
    pen.moveTo(sharp(spot[0]), spot[1] + 9); pen.lineTo(sharp(spot[0]), bottom);
    pen.moveTo(spot[0] + 9, sharp(spot[1])); pen.lineTo(right, sharp(spot[1]));
    pen.strokeStyle = 'rgb(25 25 25 / .86)';
    pen.lineWidth = 3;
    pen.stroke();
    pen.setLineDash([8, 4]);
    pen.strokeStyle = SIGNAL;
    pen.lineWidth = 1;
    pen.stroke();
    pen.setLineDash([]);
  }
  pen.fillStyle = '#efeede';
  pen.fillRect(0, bottom, w, RULER);
  pen.fillRect(right, 0, RULER, bottom);
  pen.beginPath();
  pen.moveTo(0, sharp(bottom)); pen.lineTo(sharp(right), sharp(bottom)); pen.lineTo(sharp(right), 0);
  const fine = step / 10;
  const long = (v) => (Math.round(v / fine) % 10 === 0 ? RULER : Math.round(v / fine) % 5 === 0 ? 8 : 4);
  each(x, w, fine, (v) => { const a = sharp(px(v)); if (a < right) { pen.moveTo(a, bottom); pen.lineTo(a, bottom + long(v)); } });
  each(z, h, fine, (v) => { const b = sharp(py(v)); if (b < bottom) { pen.moveTo(right, b); pen.lineTo(right + long(v), b); } });
  pen.strokeStyle = '#484842';
  pen.lineWidth = 1;
  pen.stroke();
  pen.font = "500 12px Oswald, 'Microsoft YaHei', sans-serif";
  pen.textBaseline = 'alphabetic';
  pen.fillStyle = INK;
  /** Along the bottom, or turned, along the right edge. */
  const write = (text, along, down, act = () => pen.fillText(text, 0, 0)) => { pen.save(); if (down) { pen.translate(w - 5, along); pen.rotate(-Math.PI / 2); } else pen.translate(along, h - 5); act(); pen.restore(); };
  const tags = (seen ? [[picked.x, spot[0], false], [picked.z, spot[1], true]] : []).map(([value, along, down]) => {
    value = (down ? 'Z  ' : 'X  ') + value;
    const wide = pen.measureText(value).width + 14;
    return { value, down, wide, from: Math.min(Math.max(along - wide / 2, 0), (down ? bottom : right) - wide) };
  });
  const clear = (from, to, down) => !tags.some((t) => t.down === down && from < t.from + t.wide + 4 && to > t.from - 4);
  each(x, w, step, (v) => { const wide = pen.measureText(String(v)).width; if (px(v) + wide + 12 < right && clear(px(v), px(v) + wide + 5, false)) write(String(v), px(v) + 5); });
  each(z, h, step, (v) => { const wide = pen.measureText(String(v)).width; if (py(v) - wide - 12 > 0 && py(v) < bottom && clear(py(v) - wide - 5, py(v), true)) write(String(v), py(v) - 5, true); });
  pen.fillRect(right, bottom, RULER, RULER);
  pen.fillStyle = '#f5f3ea';
  pen.fillText('X', right + 4, h - 4);
  pen.fillText('Z', right + 14, h - 10);
  for (const { value, down, wide, from } of tags) {
    pen.fillStyle = INK;
    if (down) pen.fillRect(right - 3, from - 1, RULER + 3, wide + 2); else pen.fillRect(from - 1, bottom - 3, wide + 2, RULER + 3);
    pen.fillStyle = SIGNAL;
    if (down) pen.fillRect(right, from, RULER, wide); else pen.fillRect(from, bottom, wide, RULER);
    pen.fillStyle = INK;
    write(String(value), down ? from + wide - 7 : from + 7, down);
  }
}
