// The lines behind the chamber: a survey map on which the half circle is the hill. Contours leave its edge as true arcs and
// loosen further out, lights run along them, and now and then a line is cut across at the slant of the school's mark.
import { still } from './motion.js';

const [CX, CY, R] = [1000, 1016, 1044]; // the drawing units of gauge.js
const SLANT = Math.PI / 3;
const [ACROSS, UP] = [Math.cos(SLANT), Math.sin(SLANT)];
const SIGNAL = [24, 209, 255];
const STEPS = 150; // points on one contour, over the half turn
const clamp = (v) => Math.min(1, Math.max(0, v));
const ease = (t) => 1 - (1 - clamp(t)) ** 3;
const between = (a, b) => a + (b - a) * Math.random();
const rgba = (c, a) => `rgb(${c.map(Math.round).join(' ')} / ${a.toFixed(3)})`;

/** `quiet` are the texts on top: lines fade behind them and lights go out, or a dot beside a number would read as a point. */
export function createField(canvas, gauge, quiet) {
  const ctx = canvas.getContext('2d');
  let [width, height, x0, y0, edge, step, count] = [0, 0, 0, 0, 0, 0, 0];
  let [visible, covered, running, before, clock] = [false, false, false, 0, 0];
  const lit = { on: 0, to: 0, at: Math.PI / 2, wide: 0, colour: SIGNAL, next: null }; // the part that takes a faction's colour
  let lights = [];
  let cuts = [];
  let rest = 1.4; // seconds until the next cut
  let hollows = []; // one soft-edged picture per text, to rub out with

  /** How far contour `k` is from the middle at angle `a`: neighbours never touch, however far out they are. */
  function far(k, a) {
    const loose = Math.min(k, 7) * 0.3;
    const sway = Math.sin(3 * a + 0.22 * k + 0.26 * clock) * 0.5 + Math.sin(7 * a - 0.3 * k - 0.33 * clock + 1.3) * 0.3 + Math.sin(12 * a + 0.17 * k + 0.42 * clock) * 0.2;
    const rise = lit.on * 0.9 * Math.exp(-k / 3) * Math.exp(-((Math.max(0, Math.abs(a - lit.at) - lit.wide) / 0.13) ** 2));
    return edge + step * (k + loose * sway + rise);
  }
  const point = (k, a) => { const r = far(k, a); return [x0 + r * Math.cos(a), y0 - r * Math.sin(a)]; };

  function contour(k, open) {
    const path = new Path2D();
    let inside = false;
    for (let i = 0; i <= STEPS * open; i += 1) {
      const [x, y] = point(k, Math.PI * (1 - i / STEPS));
      const here = x > -40 && x < width + 40 && y > -40;
      if (here && inside) path.lineTo(x, y); else if (here) path.moveTo(x, y);
      inside = here;
    }
    return path;
  }
  /** Colour around the lit angle, nothing elsewhere. */
  function glow(alpha) {
    const soft = 0.2;
    const half = lit.wide + soft;
    const wheel = ctx.createConicGradient(-(lit.at + half), x0, y0);
    const part = (v) => clamp(v / (2 * Math.PI));
    wheel.addColorStop(0, rgba(lit.colour, 0));
    wheel.addColorStop(part(soft), rgba(lit.colour, alpha));
    wheel.addColorStop(part(2 * half - soft), rgba(lit.colour, alpha));
    wheel.addColorStop(part(2 * half), rgba(lit.colour, 0));
    return wheel;
  }

  /* Lights run along a contour with a tail behind them. */
  function light(first) {
    const way = Math.random() < 0.5 ? 1 : -1;
    const k = Math.floor(between(0, count));
    return { k, way, a: first ? between(0.1, Math.PI - 0.1) : way > 0 ? -0.05 : Math.PI + 0.05, speed: between(90, 190), age: 0 };
  }
  function drawLight(l, colour) {
    const r = edge + step * l.k;
    const tail = 90 / r;
    for (let i = 0; i < 9; i += 1) {
      const [a, b] = [l.a - (l.way * tail * i) / 9, l.a - (l.way * tail * (i + 1)) / 9];
      ctx.strokeStyle = rgba(colour, clamp(l.age * 2) * (1 - i / 9) ** 2 * 0.9);
      ctx.beginPath();
      ctx.moveTo(...point(l.k, a));
      ctx.lineTo(...point(l.k, b));
      ctx.stroke();
    }
    const [x, y] = point(l.k, l.a);
    ctx.fillStyle = rgba([244, 246, 246], clamp(l.age * 2));
    ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
  }

  /* Cuts: beside the hill on the left, out of it on the right, there with a level end. */
  let side = 1;
  function cut() {
    side = -side;
    const off = side < 0 ? -(edge + step * between(0.7, 3.6)) : edge * between(-0.2, 0.5);
    const at = (s) => [x0 + off * UP + s * ACROSS, y0 + off * ACROSS - s * UP];
    const from = side < 0 ? Math.max((off * ACROSS + y0 - height) / UP, -(x0 + off * UP) / ACROSS) : Math.sqrt(Math.max(0, edge ** 2 - off ** 2));
    const top = (y0 + off * ACROSS) / UP;
    const bend = side < 0 ? null : at(from + (top - from) * between(0.35, 0.75));
    const line = bend ? [at(from), bend, [width, bend[1]]] : [at(from), at(top)];
    const parts = line.slice(1).map((p, i) => Math.hypot(p[0] - line[i][0], p[1] - line[i][1]));
    const long = parts.reduce((a, b) => a + b, 0);
    // Where it crosses a contour a small square stays for a while.
    const marks = [];
    let last = null;
    for (let s = 0; s <= long; s += 3) {
      const [x, y] = along({ line, parts }, s);
      const [r, a] = [Math.hypot(x - x0, y - y0), Math.atan2(y0 - y, x - x0)];
      let k = 0;
      while (k < count && far(k, a) < r) k += 1;
      if (last !== null && k !== last) marks.push({ s, k: Math.min(k, last), a });
      last = k;
    }
    return { line, parts, long, marks, age: 0 };
  }
  function along({ line, parts }, s) {
    let i = 0;
    while (i < parts.length - 1 && s > parts[i]) { s -= parts[i]; i += 1; }
    const t = s / parts[i];
    return [line[i][0] + (line[i + 1][0] - line[i][0]) * t, line[i][1] + (line[i + 1][1] - line[i][1]) * t];
  }
  function drawCut(c, colour) {
    const [head, tail] = [ease(c.age / 1.1) * c.long, ease((c.age - 2.6) / 1) * c.long];
    ctx.beginPath();
    ctx.moveTo(...along(c, tail));
    let s = 0;
    for (let i = 0; i < c.parts.length - 1; i += 1) { s += c.parts[i]; if (s > tail && s < head) ctx.lineTo(...c.line[i + 1]); }
    ctx.lineTo(...along(c, head));
    ctx.strokeStyle = rgba(colour, 0.55);
    ctx.stroke();
    ctx.fillStyle = rgba(colour, 0.95);
    for (const m of c.marks) if (m.s < head && m.s > tail) { const [x, y] = point(m.k, m.a); ctx.fillRect(x - 2, y - 2, 4, 4); }
    if (head < c.long) { const [x, y] = along(c, head); ctx.fillStyle = '#f4f6f6'; ctx.fillRect(x - 2.5, y - 2.5, 5, 5); }
  }

  function hollow({ x, y, width: w, height: h }) {
    const soft = width < 600 ? 13 : 22;
    const image = document.createElement('canvas');
    [image.width, image.height] = [Math.ceil(w) + 4 * soft, Math.ceil(h) + 4 * soft];
    const pen = image.getContext('2d');
    // Only the shadow is wanted, so what casts it stands outside the picture.
    pen.shadowBlur = soft * 1.6;
    pen.shadowColor = '#000';
    pen.shadowOffsetX = image.width;
    pen.fillRect(soft * 1.4 - image.width, soft * 1.4, w + 1.2 * soft, h + 1.2 * soft);
    return { image, x: x - 2 * soft, y: y - 2 * soft };
  }
  function rub(alpha) {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.globalAlpha = alpha;
    for (const { image, x, y } of hollows) ctx.drawImage(image, x, y);
    ctx.globalAlpha = 1;
  }
  /** From the top down: lights and cuts, the lit part, the contours. */
  function draw() {
    ctx.clearRect(0, 0, width, height);
    ctx.lineWidth = 1;
    ctx.globalCompositeOperation = 'source-over';
    if (!still.matches) {
      const colour = SIGNAL.map((v, i) => v + (lit.colour[i] - v) * lit.on);
      for (const l of lights) drawLight(l, colour);
      for (const c of cuts) drawCut(c, colour);
      rub(1);
    }
    ctx.globalCompositeOperation = 'destination-over';
    for (let k = 0; k < count; k += 1) {
      const open = still.matches ? 1 : ease((clock - k * 0.06) / 1.4);
      if (open <= 0) break;
      const path = contour(k, open);
      if (lit.on > 0.01 && ctx.createConicGradient) { ctx.strokeStyle = glow(lit.on * 0.9 * Math.exp(-k / 5)); ctx.stroke(path); }
      const main = k % 4 === 0; // every fourth is heavier, as on a map
      ctx.strokeStyle = rgba(main ? [84, 112, 122] : [58, 76, 83], (main ? 0.95 : 0.8) * (1 - (0.55 * k) / count));
      ctx.stroke(path);
    }
    rub(0.8);
  }

  function frame(now) {
    if (!running) return;
    requestAnimationFrame(frame);
    if (now - before < 12) return; // no more than some 80 a second
    const dt = Math.min(50, now - before) / 1000;
    before = now;
    clock += dt;
    const near = 1 - Math.exp(-dt / 0.14);
    lit.on += (lit.to - lit.on) * near;
    if (lit.next) {
      lit.at += (lit.next.at - lit.at) * near;
      lit.wide += (lit.next.wide - lit.wide) * near;
      lit.colour = lit.colour.map((v, i) => v + (lit.next.colour[i] - v) * near);
    }
    if (clock > 1.2) {
      lights = lights.map((l) => { l.age += dt; l.a += (l.way * l.speed * dt) / (edge + step * l.k); return l.a > Math.PI + 0.1 || l.a < -0.1 ? light() : l; });
      while (lights.length < Math.min(7, count)) lights.push(light(true));
      rest -= dt;
      if (rest < 0) { cuts.push(cut()); rest = between(2.2, 3.6); }
      for (const c of cuts) c.age += dt;
      cuts = cuts.filter((c) => c.age < 3.6);
    }
    draw();
  }
  function wake() {
    const go = visible && !covered && width > 0;
    if (still.matches) { running = false; if (go) draw(); return; }
    if (go && !running) { running = true; before = performance.now(); requestAnimationFrame(frame); } else if (!go) running = false;
  }

  const sizes = new ResizeObserver(() => {
    const ratio = Math.min(devicePixelRatio, 2);
    [width, height] = [canvas.clientWidth, canvas.clientHeight];
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    // All boxes shrink together while the page scrolls, so their proportion is what counts.
    const mine = canvas.getBoundingClientRect();
    const zoom = width / (mine.width || 1);
    const box = (node) => { const b = node.getBoundingClientRect(); return { x: (b.x - mine.x) * zoom, y: (b.y - mine.y) * zoom, width: b.width * zoom, height: b.height * zoom }; };
    const its = box(gauge);
    const unit = its.width / 2160;
    [x0, y0] = [its.x + (CX + 80) * unit, its.y + (CY + 64) * unit];
    step = Math.min(56, Math.max(24, 84 * unit));
    edge = (R + 24) * unit + step * 0.65;
    count = Math.min(26, Math.ceil((Math.hypot(Math.max(x0, width - x0), y0) - edge) / step) + 2);
    hollows = quiet.map(box).filter((b) => b.width > 0).map(hollow);
    cuts = [];
    lights = [];
    if (width) draw();
    wake();
  });
  for (const node of [canvas, ...quiet]) sizes.observe(node);
  new IntersectionObserver(([{ isIntersecting }]) => { visible = isIntersecting; wake(); }).observe(canvas);
  // On wide screens the chamber stays put while the news slides over it: once its end has passed the foot of the screen,
  // none of it is left to see. Elsewhere it scrolls away, which the observer above notices.
  const chamber = canvas.closest('.chamber');
  new IntersectionObserver(([{ isIntersecting }]) => {
    covered = !isIntersecting && getComputedStyle(chamber.firstElementChild).position === 'sticky';
    wake();
  }, { rootMargin: '-100% 0px 0px 0px' }).observe(chamber);
  still.addEventListener('change', wake);

  return {
    /** Lifts and colours the contours over the angles `from` to `to`; without a colour they go back to rest.
     `colour` is what common.js's edgeOf() gives: rgb() or plain white. */
    light({ from, to, colour } = {}) {
      lit.to = colour ? 1 : 0;
      if (colour) {
        lit.next = { at: (from + to) / 2, wide: Math.abs(to - from) / 2, colour: (colour.match(/\d+/g) ?? [255, 255, 255]).map(Number) };
        if (lit.on < 0.05) Object.assign(lit, lit.next);
      }
      if (still.matches) { Object.assign(lit, lit.next, { on: lit.to }); wake(); }
    },
  };
}
