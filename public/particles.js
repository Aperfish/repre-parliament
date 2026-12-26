// The cloud of dots in the town section. Shapes are numbered 0 emblems, 1 mark, 2 places, 3 free places, and -1 is
// scattered; the cloud moves to any number in between. It draws only while something is moving and in sight.
import { still } from './motion.js';

const SIGNAL = [24, 209, 255];
const PAPER = [244, 246, 246];
const FAINT = [58, 70, 75];
const QUIET = [92, 106, 111];

function random(seed) { // the same cloud every time
  let a = seed;
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

async function picture(url) {
  const res = await fetch(url);
  let blob = await res.blob();
  if (/svg/.test(blob.type)) { // Firefox draws an SVG on a canvas only if it states its size
    const doc = new DOMParser().parseFromString(await blob.text(), 'image/svg+xml');
    const [, , w, h] = (doc.documentElement.getAttribute('viewBox') ?? '0 0 100 100').split(/[\s,]+/).map(Number);
    doc.documentElement.setAttribute('width', w);
    doc.documentElement.setAttribute('height', h);
    blob = new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' });
  }
  const img = new Image();
  img.src = URL.createObjectURL(blob);
  try { await img.decode(); } finally { setTimeout(() => URL.revokeObjectURL(img.src), 1000); }
  return img;
}

/** `count` dots on a regular grid covering the picture: [{ x, y }] with the longer side from -0.5 to 0.5, and their spacing. */
export async function dots(url, count) {
  const size = 240;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const img = url && await picture(url).catch(() => null);
  if (img) {
    const k = size / Math.max(img.naturalWidth, img.naturalHeight);
    ctx.drawImage(img, (size - img.naturalWidth * k) / 2, (size - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
  } else { ctx.arc(size / 2, size / 2, size / 2, 0, 7); ctx.fill(); }
  const { data } = ctx.getImageData(0, 0, size, size);
  const cover = (step) => {
    const found = [];
    for (let y = step / 2; y < size; y += step) for (let x = step / 2; x < size; x += step) if (data[((y | 0) * size + (x | 0)) * 4 + 3] > 120) found.push({ x: x / size - 0.5, y: y / size - 0.5 });
    return found;
  };
  let [fine, coarse] = [1, 60];
  for (let i = 0; i < 14; i += 1) { const step = (fine + coarse) / 2; if (cover(step).length > count) fine = step; else coarse = step; }
  const found = cover(coarse); // never more than there are dots, so no hole is left; the spare ones double up
  const list = found.length ? Array.from({ length: count }, (_, i) => found[Math.floor((i * found.length) / count)]) : Array.from({ length: count }, () => ({ x: 0, y: 0 }));
  return { list, step: coarse / size };
}

export function createParticles(canvas, { count, per, places, members, mark, groups }) {
  const ctx = canvas.getContext('2d');
  const rand = random(71);
  const n = groups.length;
  // Where the emblems stand, as shares of the square in the middle of the canvas.
  const spots = n === 1 ? [{ x: 0.5, y: 0.46, size: 0.62 }] : n === 2 ? [{ x: 0.27, y: 0.46, size: 0.4 }, { x: 0.73, y: 0.46, size: 0.4 }]
    : Array.from({ length: n }, (_, i) => { const a = -Math.PI / 2 + (i * 2 * Math.PI) / n; return { x: 0.5 + 0.31 * Math.cos(a), y: 0.52 + 0.3 * Math.sin(a), size: n === 3 ? 0.34 : 0.9 / n }; });

  /* Shapes in square units, 0 to 1. Neighbours stay neighbours from one shape to the next, so the cloud flows. */
  const turn = (p) => Math.atan2(p.y - 0.5, p.x - 0.5) + rand() * 0.25;
  const sorted = (list, by) => list.map((p) => [by(p), p]).sort((a, b) => a[0] - b[0]).map(([, p]) => p);
  const emblems = sorted(groups.flatMap(({ dots: d }, group) => d.list.map((p) => ({ x: spots[group].x + p.x * spots[group].size, y: spots[group].y + p.y * spots[group].size, group }))), turn);
  while (emblems.length < count) emblems.push(emblems[Math.floor(rand() * emblems.length)] ?? { x: 0.5, y: 0.5, group: 0 });
  const markSize = 0.84;
  const marks = sorted(mark.list.map((p) => ({ x: 0.5 + p.x * markSize, y: 0.5 + p.y * markSize })), turn);
  let dotsNow = marks.map((m, i) => ({ s0: emblems[i], s1: m }));

  const columns = Math.max(1, Math.ceil(Math.sqrt(places * 1.15)));
  const cell = 0.94 / Math.max(columns, Math.ceil(places / columns));
  const side = Math.sqrt(per);
  const gap = (cell * 0.66) / side;
  if (places) {
    const rows = Math.ceil(places / columns);
    const spotsInGrid = [];
    for (let i = 0; i < places; i += 1) {
      const [x0, y0] = [0.5 + ((i % columns) - (columns - 1) / 2) * cell, 0.5 + (Math.floor(i / columns) - (rows - 1) / 2) * cell];
      const taken = i < members;
      const rim = [];
      for (let k = 0; k < per; k += 1) {
        const [cx, cy] = [k % side, Math.floor(k / side)];
        if (taken || cx === 0 || cy === 0 || cx === side - 1 || cy === side - 1) rim.push([cx, cy]);
      }
      for (let k = 0; k < per; k += 1) { const [cx, cy] = rim[k % rim.length]; spotsInGrid.push({ x: x0 + (cx - (side - 1) / 2) * gap, y: y0 + (cy - (side - 1) / 2) * gap, taken }); }
    }
    dotsNow = sorted(dotsNow, (d) => d.s1.y + rand() * 0.18).map((d, i) => ({ ...d, s2: spotsInGrid[i] }));
  }
  // One colour change per group and frame: sorted by faction, then by whether the place is taken.
  dotsNow.sort((a, b) => a.s0.group - b.s0.group || Number(b.s2?.taken ?? true) - Number(a.s2?.taken ?? true));
  const X = [-1, 0, 1, 2].map(() => new Float32Array(count));
  const Y = X.map(() => new Float32Array(count));
  const lag = Float32Array.from({ length: count }, () => rand());
  const [offX, offY] = [new Float32Array(count), new Float32Array(count)];
  const batches = [];
  dotsNow.forEach(({ s0, s1, s2 }, i) => {
    const a = rand() * Math.PI * 2;
    const r = 0.55 + rand() * 0.6;
    [[0.5 + Math.cos(a) * r, 0.5 + Math.sin(a) * r], [s0.x, s0.y], [s1.x, s1.y], [(s2 ?? s1).x, (s2 ?? s1).y]].forEach(([x, y], k) => { X[k][i] = x; Y[k][i] = y; });
    const taken = s2?.taken ?? true;
    const last = batches.at(-1);
    if (last?.group === s0.group && last.taken === taken) last.end = i + 1; else batches.push({ group: s0.group, taken, start: i, end: i + 1 });
  });
  const tint = groups.map((g) => { ctx.fillStyle = '#000'; ctx.fillStyle = g.color; return ctx.fillStyle.match(/^#/) ? [1, 3, 5].map((k) => parseInt(ctx.fillStyle.slice(k, k + 2), 16)) : ctx.fillStyle.match(/[\d.]+/g).slice(0, 3).map(Number); });
  const colourAt = ({ group, taken }, k) => (k <= 0 ? tint[group] : k === 1 ? SIGNAL : k === 2 ? (taken ? PAPER : FAINT) : taken ? QUIET : SIGNAL);
  const steps = [mark.step * markSize, (groups[0]?.dots.step ?? 0.01) * spots[0].size, mark.step * markSize, places ? gap : mark.step * markSize];

  let [width, height, square, left, top] = [0, 0, 0, 0, 0];
  let [target, shown] = [-1, -1];
  let [visible, running, before] = [false, false, 0];
  const pointer = { x: 0, y: 0, inside: false };

  function draw(dt) {
    const from = Math.min(Math.floor(shown), 2);
    const u = shown - from;
    const [a, b] = [Math.min(from + 1, 3), Math.min(from + 2, 3)];
    ctx.clearRect(0, 0, width, height);
    ctx.globalAlpha = shown < 0 ? Math.max(0, 1 + shown) : 1;
    const dot = Math.max(1, (steps[a] + (steps[b] - steps[a]) * u) * square * 0.66);
    const reach = square * 0.13;
    const back = Math.exp(-dt / 130);
    let moving = false;
    for (const batch of batches) {
      const [c, d] = [colourAt(batch, from), colourAt(batch, from + 1)];
      const mix = u * u * (3 - 2 * u);
      const lift = Math.sin(Math.PI * mix) * 60; // red and cyan meet in white, not in grey
      ctx.fillStyle = `rgb(${c.map((v, k) => Math.round(v + (d[k] - v) * mix + lift)).join(' ')})`;
      for (let i = batch.start; i < batch.end; i += 1) {
        const t = Math.min(1, Math.max(0, u * 1.55 - lag[i] * 0.55));
        const e = t * t * (3 - 2 * t);
        const [dx, dy] = [X[b][i] - X[a][i], Y[b][i] - Y[a][i]];
        const bend = Math.sin(Math.PI * e) * 0.22; // paths curve to one side, so the cloud turns as it goes
        let x = left + (X[a][i] + dx * e - dy * bend) * square;
        let y = top + (Y[a][i] + dy * e + dx * bend) * square;
        if (pointer.inside) {
          const [px, py] = [x - pointer.x, y - pointer.y];
          const far = Math.hypot(px, py) || 1;
          if (far < reach) { const push = (1 - far / reach) ** 2 * reach * 0.75; offX[i] += ((px / far) * push - offX[i]) * (1 - back); offY[i] += ((py / far) * push - offY[i]) * (1 - back); } else { offX[i] *= back; offY[i] *= back; }
        } else { offX[i] *= back; offY[i] *= back; }
        if (Math.abs(offX[i]) + Math.abs(offY[i]) > 0.15) moving = true;
        x += offX[i];
        y += offY[i];
        ctx.fillRect(x - dot / 2, y - dot / 2, dot, dot);
      }
    }
    return moving;
  }
  function frame(now) {
    const dt = Math.min(50, Math.max(0, now - before)); // a frame's time can lie before the call that asked for it
    before = now;
    shown += (target - shown) * (1 - Math.exp(-dt / 110));
    if (Math.abs(target - shown) < 0.0008) shown = target;
    const moving = draw(dt);
    running = visible && (shown !== target || moving);
    if (running) requestAnimationFrame(frame);
  }
  function wake() {
    if (!visible || running || !width) return;
    if (still.matches) { shown = target; draw(1000); return; }
    running = true;
    before = performance.now();
    requestAnimationFrame(frame);
  }
  return {
    spots: spots.map(({ x, y, size }) => ({ x, y: y + size / 2 })),
    resize() {
      const ratio = Math.min(devicePixelRatio, 2);
      if (width === canvas.clientWidth && height === canvas.clientHeight) return;
      [width, height] = [canvas.clientWidth, canvas.clientHeight];
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      square = Math.min(width, height) * 0.86;
      [left, top] = [(width - square) / 2, (height - square) / 2];
      canvas.parentElement.style.setProperty('--square', `${square}px`);
      if (width) draw(0);
      wake();
    },
    /** Moves towards a shape; in-between numbers are in-between shapes. */
    to(next) { target = still.matches ? Math.round(Math.max(0, next)) : next; wake(); },
    show(now) { visible = now; wake(); },
    /** Dots make way for the pointer. */
    follow(node) {
      let box;
      addEventListener('scroll', () => { box = null; }, { passive: true });
      node.addEventListener('pointermove', (e) => { box ??= node.getBoundingClientRect(); pointer.x = e.clientX - box.left; pointer.y = e.clientY - box.top; pointer.inside = true; wake(); });
      node.addEventListener('pointerleave', () => { pointer.inside = false; wake(); });
    },
  };
}
