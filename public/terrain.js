// Puts the land behind the map of the machines. It is drawn in patches, each only once for a scale and beside the page
// (terrain-make.js), so that moving the map is nothing but moving pictures.
import { PATCH, SIDE, SQUARES, createShop, shelf } from './terrain-make.js';

const [FINE, ROUND] = [3.1, 4.5]; // pixels a square takes at least, of the data and of what is made up between it
const KEPT = 260; // pictures

/** The size of the squares that goes with a scale, given in pixels per block. */
function squareFor(s, ratio) {
  const sharp = s * Math.min(ratio, 1.6);
  // The world overview uses one relief grid on both standard and high-density screens.
  if (s < 0.013) return s * 512 >= FINE ? 512 : 1024;
  let square = SQUARES.find((q) => q * sharp >= FINE) ?? SQUARES.at(-1);
  while (square <= SQUARES[0] && square / 2 * sharp >= ROUND) square /= 2;
  return square;
}
const ratioNow = () => Math.min(2, devicePixelRatio || 1);
/** The nearest scale at which patches are a whole number of pixels wide, so that they are shown just as they were drawn. */
export function snap(s) {
  const ratio = ratioNow();
  const unit = PATCH * squareFor(s, ratio) * ratio;
  return Math.max(1, Math.round(s * unit)) / unit;
}

/** Somebody who draws patches: a worker, or where there cannot be one, the page in its pauses. */
function hire(take) {
  let order = null;
  let latest = [];
  const deliver = (key, image) => { latest = latest.filter((job) => job.key !== key); take(key, image); };
  const alone = () => { order = createShop(deliver); order(latest); };
  const together = () => {
    if (typeof OffscreenCanvas !== 'function' || typeof Worker !== 'function') { alone(); return; }
    try {
      const worker = new Worker(new URL('./terrain-worker.js', import.meta.url), { type: 'module' });
      let works = false;
      worker.onmessage = ({ data: { key, image } }) => { works = true; deliver(key, image); };
      worker.onerror = () => { if (!works) { worker.terminate(); alone(); } };
      order = (jobs) => worker.postMessage(jobs);
      if (latest.length) order(latest);
    } catch { alone(); }
  };
  if (document.prerendering) { // a worker would only begin when the page is opened, and then it is too late
    order = createShop(deliver);
    document.addEventListener('prerenderingchange', () => { order([]); together(); }, { once: true });
  } else together();
  return (jobs) => { latest = jobs; order(jobs); };
}

/** Draws on `canvas`; `redraw` is called when there is more to be seen. Without the data, or in an old browser, there is just none. */
export function createTerrain(canvas, redraw) {
  const pen = canvas.getContext('2d');
  const pictures = shelf(KEPT);
  const failed = new Set();
  let layers = []; // the scales that were drawn last, the latest first
  let asked = '';
  let due = 0;
  const order = hire((key, image) => {
    if (image) pictures.set(key, image); else failed.add(key);
    // Several often come at once. Out of sight there are no frames to wait for.
    if (!due) due = document.hidden || document.prerendering ? setTimeout(() => { due = 0; redraw(); }) : requestAnimationFrame(() => { due = 0; redraw(); });
  });
  const layerOf = (world, square, s, ratio) => {
    const size = Math.max(1, Math.round(PATCH * square * s * ratio));
    const key = [world, square, size, ratio].join();
    return layers.find((one) => one.key === key) ?? { key, world, square, size, ratio, s: size / PATCH / square / ratio };
  };

  return {
    pen,
    /**
     * `moving` says that the scale is just changing: then what is there is stretched as far as it goes. On the way to
     * `goal`, another such view, only what is to be seen there is worth drawing.
     */
    draw({ world, x, z, s }, [w, h], moving = false, goal = null) {
      const ratio = ratioNow();
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.clearRect(0, 0, canvas.width, canvas.height);
      pen.imageSmoothingEnabled = true;
      pen.imageSmoothingQuality = 'medium';
      layers = layers.filter((one) => one.world === world && one.ratio === ratio);
      const stretched = layers.length ? s / layers[0].s : 0;
      const end = goal && layers.length ? layerOf(world, squareFor(goal.s, ratio), goal.s, ratio) : null;
      if (end) layers = [end, ...layers.filter((one) => one !== end)].slice(0, 3);
      else if (!(moving && stretched > 0.55 && stretched < 1.9)) {
        const square = squareFor(s, ratio);
        // To begin with, all of it at once from the coarsest data that makes a picture of a reasonable size.
        const rough = !layers.length && SQUARES.findLast((q) => q >= square * 4 && PATCH * q * s * ratio < 1300);
        const now = [layerOf(world, square, s, ratio), ...(rough ? [layerOf(world, rough, s, ratio)] : [])];
        layers = [...now, ...layers.filter((one) => !now.includes(one))].slice(0, 3);
      }
      /** The patches of a layer that are in sight, now or in another view, with where they go. */
      const patches = (one, { x, z, s }) => {
        const side = PATCH * one.square; // blocks
        const last = Math.ceil(SIDE / side) - 1;
        const range = (middle, pixels) => [-1, 1].map((way) => Math.min(last, Math.max(0, Math.floor((middle + way * pixels / 2 / s + SIDE / 2) / side))));
        const [[a0, a1], [b0, b1]] = [range(x, w), range(z, h)];
        const exact = Math.abs(one.s / s - 1) < 1e-6;
        const [left, top] = [((-SIDE / 2 - x) * s + w / 2) * ratio, ((-SIDE / 2 - z) * s + h / 2) * ratio];
        const edge = (from, i) => (exact ? Math.round(from) + i * one.size : Math.round(from + i * side * s * ratio));
        const found = [];
        for (let b = b0; b <= b1; b += 1) for (let a = a0; a <= a1; a += 1) {
          const key = `${one.key} ${a} ${b}`;
          const [px, py] = [edge(left, a), edge(top, b)];
          found.push({ key, a, b, layer: one, image: pictures.get(key), at: [px, py, edge(left, a + 1) - px, edge(top, b + 1) - py] });
        }
        return found;
      };
      const now = { x, z, s };
      const close = !end || Math.abs(Math.log2(s / end.s)) < 1.2; // or else there would be thousands of patches of it, or one
      const all = layers.map((one) => (one === end && !close ? [] : patches(one, now)));
      const lacking = (some) => some.filter((one) => !one.image && !failed.has(one.key));
      const missing = lacking(end ? patches(end, goal) : all[0]);
      // What is there of the others shows through until the first is complete. Stretched too far, it would only be a blur.
      const blur = (one) => (end && one !== end ? Math.min(1, 2 / Math.max(s / one.s, one.s / s)) ** 1.5 : 1);
      const under = end || missing.length ? all.map((some, i) => [some, blur(layers[i])]).toReversed() : [[all[0], 1]];
      for (const [some, much] of under) { pen.globalAlpha = much; if (much > 0.04) for (const { image, at } of some) if (image) pen.drawImage(image, ...at); }
      pen.globalAlpha = 1;
      // The rough one comes first, then the nearest to the middle.
      const far = ({ at }) => Math.hypot(at[0] + at[2] / 2 - canvas.width / 2, at[1] + at[3] / 2 - canvas.height / 2);
      const first = !end && all.length > 1 && !all.flat().some((one) => one.image) ? all[1] : [];
      const jobs = [...first, ...missing.sort((a, b) => far(a) - far(b))].map(({ key, a, b, layer: { square, size } }) => ({ key, a, b, world, square, size, ratio }));
      const wish = jobs.map((job) => job.key).join();
      if (wish && wish !== asked) order(jobs);
      asked = wish;
      return ratio;
    },
  };
}
