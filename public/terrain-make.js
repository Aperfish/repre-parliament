// The land behind the map of the machines, in black and grey: a relief lit from the north-west that stands a little
// above the water. dev/terrain.mjs made the data out of the biomes on the server's own map: for every square how much of
// it is sea, in eighths, and how high or how deep it is. In five sizes of squares, cut into tiles of which only those in
// sight are fetched; closer than the finest of them, the land is rounded off. Here it is drawn, patch by patch.
import THERE from './terrain-tiles.js';

export const SIDE = 202752; // blocks: a whole world and a little beyond its border, around 0, 0
export const SQUARES = [64, 128, 256, 512, 1024]; // blocks to a square
export const TILE = 198; // squares to a side of a file
export const OUTSIDE = 9; // beyond the border of the world
export const SEA = 4; // eighths, from which on it is sea
export const PATCH = 66; // squares to a side of one picture
const RIM = 2; // squares around it that are drawn along, for what reaches over from them
const SHAPES = 90; // patches kept as paths and heights, for another scale

/* Greys by height, from the beach to the peaks, and by depth: the plains stay quiet, and only the ridges stand out. */
const LAND = [[0, 28, 33, 36], [16, 37, 44, 48], [20, 47, 55, 59], [24, 62, 72, 77], [29, 84, 95, 100], [34, 122, 134, 140], [44, 176, 187, 192]];
const WATER = [[0, 8, 11, 13], [2, 9, 12, 14], [8, 15, 20, 23], [10, 18, 24, 27]];
const LIGHT = 0.95; // how strongly slopes are lit, from the north-west
const ROCK = 20; // from this height on the ground is rough
const STEPS = 8; // shades to a height
const shades = (list) => {
  const out = new Uint8Array((list.at(-1)[0] * STEPS + 1) * 3);
  for (let i = 0; i * 3 < out.length; i += 1) { const k = Math.max(1, list.findIndex(([h]) => h >= i / STEPS)); const [[h0, ...a], [h1, ...b]] = [list[k - 1], list[k]]; out.set(a.map((v, c) => v + (b[c] - v) * (i / STEPS - h0) / (h1 - h0)), i * 3); }
  return out;
};
const [LANDS, WATERS] = [shades(LAND), shades(WATER)];
const TOP = LANDS.length / 3 - 1;

/**
 * Draws the coast through a field of `n` by `n` cells, given by the eighths of sea at its (n + 1)² corners: `dry` gets
 * the land, `shore` the line between it and the sea. Both lie as if the first corner were at `x0`, `y0`; a line passes
 * between two corners nearer to the one that is the more mixed.
 */
export function trace(wet, n, x0, y0, { dry, shore }) {
  const [x, c, inside] = [new Float64Array(8), new Float32Array(4), [false, false, false, false]];
  for (let j = 0; j < n; j += 1) {
    let run = -1; // where a row of cells that are all land began
    for (let i = 0; i <= n; i += 1) {
      let count = 0;
      if (i < n) {
        const k = j * (n + 1) + i;
        c[0] = wet[k]; c[1] = wet[k + 1]; c[2] = wet[k + n + 2]; c[3] = wet[k + n + 1];
        for (let q = 0; q < 4; q += 1) { inside[q] = c[q] < SEA; if (inside[q]) count += 1; }
      }
      if (count === 4 && run < 0) run = i;
      if (count < 4 && run >= 0) { dry.rect(x0 + run, y0 + j, i - run, 1); run = -1; }
      if (count === 0 || count === 4) continue;
      let [found, first] = [0, true];
      const to = (px, py) => { if (first) dry.moveTo(px, py); else dry.lineTo(px, py); first = false; };
      for (let q = 0; q < 4; q += 1) {
        const r = (q + 1) % 4;
        const [ax, ay, bx, by] = [q === 1 || q === 2 ? 1 : 0, q > 1 ? 1 : 0, r === 1 || r === 2 ? 1 : 0, r > 1 ? 1 : 0];
        if (inside[q]) to(x0 + i + ax, y0 + j + ay);
        if (inside[q] === inside[r]) continue;
        const t = c[q] === OUTSIDE || c[r] === OUTSIDE ? 0.5 : Math.min(0.96, Math.max(0.04, (SEA - c[q]) / (c[r] - c[q])));
        x[found] = x0 + i + ax + (bx - ax) * t;
        x[found + 1] = y0 + j + ay + (by - ay) * t;
        to(x[found], x[found + 1]);
        found += 2;
      }
      dry.closePath();
      if (c.includes(OUTSIDE)) continue; // the end of the world is no shore
      const turn = found === 8 && inside[0] ? 6 : 0; // four crossings: the line goes round each of the two dry corners
      for (let q = 0; q < found; q += 4) { const [a, b] = [(q + turn) % found, (q + 2 + turn) % found]; shore.moveTo(x[a], x[a + 1]); shore.lineTo(x[b], x[b + 1]); }
    }
  }
}

/** The finest data at any place, rounded off: a smooth surface through three squares by three of what `pick` finds there. */
function rounded({ side, wet }, pick, bx, bz, outside) {
  const [u, v] = [(bx + SIDE / 2) / SQUARES[0] - 0.5, (bz + SIDE / 2) / SQUARES[0] - 0.5];
  const [i, j] = [Math.round(u), Math.round(v)];
  if (i < 1 || j < 1 || i > side - 2 || j > side - 2 || wet[j * side + i] === OUTSIDE) return outside;
  const [s, t] = [u - i, v - j];
  let sum = 0;
  for (let b = -1; b < 2; b += 1) {
    const down = b < 0 ? 0.5 * (0.5 - t) ** 2 : b ? 0.5 * (0.5 + t) ** 2 : 0.75 - t * t;
    for (let a = -1; a < 2; a += 1) {
      const k = (j + b) * side + i + a;
      const n = wet[k] === OUTSIDE ? j * side + i : k;
      sum += down * (a < 0 ? 0.5 * (0.5 - s) ** 2 : a ? 0.5 * (0.5 + s) ** 2 : 0.75 - s * s) * pick(n);
    }
  }
  return sum;
}
const hash = (x, y) => { let h = Math.imul(x, 374761393) + Math.imul(y, 668265263); h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 - 0.5; };
/** Smooth noise around 0, with bumps this far apart. */
function noise(x, y) {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [s, t] = [x - i, y - j].map((v) => v * v * (3 - 2 * v));
  return (hash(i, j) * (1 - s) + hash(i + 1, j) * s) * (1 - t) + (hash(i, j + 1) * (1 - s) + hash(i + 1, j + 1) * s) * t;
}

async function load(name, tries = 3) {
  try {
    const res = await fetch(new URL(`./terrain/${name}.gz`, import.meta.url));
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    return new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
  } catch (error) {
    if (tries < 2) throw error;
    await new Promise((resolve) => { setTimeout(resolve, 900); });
    return load(name, tries - 1);
  }
}

/** Something to draw on that is not on the page. */
function sheet(w, h) {
  const canvas = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
  return [canvas, canvas.getContext('2d', { willReadFrequently: true })]; // small and drawn once: quicker without the graphics card
}
/** Keeps the latest of what it is given. */
export function shelf(most) {
  const kept = new Map();
  return {
    get(key) { const one = kept.get(key); if (one) { kept.delete(key); kept.set(key, one); } return one; },
    set(key, one) { kept.set(key, one); if (kept.size > most) { const [[old, gone]] = kept; kept.delete(old); gone.close?.(); } return one; },
  };
}

/** Makes the pictures. It runs beside the page, in terrain-worker.js, or in the page itself where that cannot be done. */
export function createMaker() {
  const grids = new Map();
  const shapes = shelf(SHAPES);
  const gridOf = (world, square) => {
    const key = `${world} ${square}`;
    if (!grids.has(key)) { const side = SIDE / square; grids.set(key, { key, world, square, side, across: side / TILE, wet: new Uint8Array(side * side).fill(OUTSIDE), high: new Uint8Array(side * side), tiles: new Map() }); }
    return grids.get(key);
  };
  const tileOf = (grid, a, b) => {
    const name = `${a}-${b}`;
    if (!grid.tiles.has(name)) {
      grid.tiles.set(name, load(`${grid.world}/${grid.square}/${name}`).then((tile) => {
        for (let j = 0; j < TILE; j += 1) {
          const to = (b * TILE + j) * grid.side + a * TILE;
          grid.wet.set(tile.subarray(j * TILE, (j + 1) * TILE), to);
          grid.high.set(tile.subarray((TILE + j) * TILE, (TILE + j + 1) * TILE), to);
        }
      }).catch((error) => { console.warn('terrain:', error.message); })); // then there is a hole in the map
    }
    return grid.tiles.get(name);
  };
  /** What a patch is made of: a grid with its coast, one with its heights, twice as fine if there is one, and when both are there. */
  function sources({ world, square, a, b }) {
    const grid = gridOf(world, Math.max(SQUARES[0], square));
    const rock = gridOf(world, Math.max(SQUARES[0], square / 2));
    const waits = [];
    for (const one of new Set([grid, rock])) {
      const tile = (squares) => Math.min(one.across - 1, Math.max(0, Math.floor(squares * square / one.square / TILE)));
      for (let j = tile(b * PATCH - RIM - 2); j <= tile((b + 1) * PATCH + RIM + 2); j += 1) for (let i = tile(a * PATCH - RIM - 2); i <= tile((a + 1) * PATCH + RIM + 2); i += 1) if (THERE[world]?.[one.square]?.[j * one.across + i] === '1') waits.push(tileOf(one, i, j));
    }
    return { grid, rock, there: Promise.all(waits) };
  }

  /**
   * The paths of the coast in one patch of squares of `square` blocks, and its relief with two pixels to a square. `grid`
   * has the coast and `rock` the heights; both are the finest there is when the squares are smaller than that.
   */
  function shape(grid, rock, square, a, b) {
    const key = `${grid.key} ${square} ${a} ${b}`;
    const known = shapes.get(key);
    if (known) return known;
    const [i0, j0, half] = [a * PATCH - RIM, b * PATCH - RIM, square / 2];
    const cells = PATCH + 2 * RIM;
    const made = square < SQUARES[0];
    const block = (squares) => squares * square - SIDE / 2;
    const wet = new Float32Array((cells + 1) ** 2);
    for (let j = 0; j <= cells; j += 1) for (let i = 0; i <= cells; i += 1) {
      const [x, y] = [i0 + i, j0 + j];
      const there = x >= 0 && y >= 0 && x < grid.side && y < grid.side;
      wet[j * (cells + 1) + i] = made ? rounded(grid, (k) => grid.wet[k], block(x + 0.5), block(y + 0.5), OUTSIDE) : there ? grid.wet[y * grid.side + x] : OUTSIDE;
    }
    const paths = { dry: new Path2D(), shore: new Path2D() };
    trace(wet, cells, i0, j0, paths);

    const n = cells * 2;
    const heights = new Float32Array((n + 2) ** 2); // with a margin
    const smooth = half < SQUARES[0];
    const wide = smooth ? (SQUARES[0] / half) ** 0.55 : 1; // what is rounded off rises over more pixels
    const rough = (smooth ? 3.4 : 5) / wide;
    const onLand = (k) => (rock.wet[k] < SEA ? rock.high[k] : 9);
    for (let j = 0; j < n + 2; j += 1) for (let i = 0; i < n + 2; i += 1) {
      const [x, z] = [block(i0 + (i - 0.5) / 2), block(j0 + (j - 0.5) / 2)];
      let h;
      if (smooth) h = rounded(rock, onLand, x, z, 10);
      else {
        const [u, v] = [Math.floor((x + SIDE / 2) / rock.square), Math.floor((z + SIDE / 2) / rock.square)];
        h = u < 0 || v < 0 || u >= rock.side || v >= rock.side ? 10 : onLand(v * rock.side + u);
      }
      if (h > ROCK) h += (noise(x / half / 2.3, z / half / 2.3) + noise(x / half / 5.1, z / half / 5.1) * 1.5) * Math.min(1, (h - ROCK) / 7) * rough;
      heights[j * (n + 2) + i] = h;
    }
    const under = (k) => (grid.wet[k] >= SEA ? Math.min(10, grid.high[k]) : 10);
    const [land, water] = [new ImageData(n, n), new ImageData(n, n)];
    for (let j = 0; j < n; j += 1) for (let i = 0; i < n; i += 1) {
      const c = (j + 1) * (n + 2) + i + 1;
      const to = 4 * (j * n + i);
      const slope = Math.max(-12, Math.min(12, (heights[c + 1] - heights[c - 1] + heights[c + n + 2] - heights[c - n - 2]) * LIGHT * wide));
      const tone = 3 * Math.min(TOP, Math.max(0, Math.round((heights[c] + slope) * STEPS)));
      land.data[to] = LANDS[tone]; land.data[to + 1] = LANDS[tone + 1]; land.data[to + 2] = LANDS[tone + 2]; land.data[to + 3] = 255;
      const [u, v] = [Math.floor((i0 + i / 2) * square / grid.square), Math.floor((j0 + j / 2) * square / grid.square)];
      const k = v * grid.side + u;
      if (u < 0 || v < 0 || u >= grid.side || v >= grid.side || grid.wet[k] === OUTSIDE) continue;
      const depth = 3 * Math.round(STEPS * (made ? rounded(grid, under, block(i0 + (i + 0.5) / 2), block(j0 + (j + 0.5) / 2), 10) : under(k)));
      water.data[to] = WATERS[depth]; water.data[to + 1] = WATERS[depth + 1]; water.data[to + 2] = WATERS[depth + 2]; water.data[to + 3] = 255;
    }
    const [one, two] = [land, water].map((image) => { const [canvas2d, ink] = sheet(n, n); ink.putImageData(image, 0, 0); return canvas2d; });
    return shapes.set(key, { ...paths, land: one, water: two });
  }
  return {
    /** Sees to it that the data for this patch is on its way. */
    expect: (job) => { sources(job); },
    /** One patch as a picture of `size` pixels to a side, for a screen with `ratio` pixels to one of the page. */
    async make(job) {
      const { square, a, b, size, ratio } = job;
      const { grid, rock, there } = sources(job);
      await there;
      const { dry, shore, land, water } = shape(grid, rock, square, a, b);
      const [out, ink] = sheet(size, size);
      const scale = size / PATCH;
      const place = (dx = 0, dy = 0) => ink.setTransform(scale, 0, 0, scale, (0.5 - a * PATCH) * scale + dx * ratio, (0.5 - b * PATCH) * scale + dy * ratio);
      const at = [a * PATCH - RIM - 0.5, b * PATCH - RIM - 0.5, PATCH + 2 * RIM, PATCH + 2 * RIM];
      ink.imageSmoothingEnabled = true;
      ink.lineCap = ink.lineJoin = 'round';
      place();
      ink.fillStyle = '#252c30';
      ink.fill(dry);
      ink.globalCompositeOperation = 'source-atop'; // on the land only
      ink.drawImage(land, ...at);
      ink.globalCompositeOperation = 'destination-over'; // and under it, its side and the water
      place(1.5, 3);
      ink.fillStyle = '#030506';
      ink.fill(dry);
      place();
      ink.drawImage(water, ...at);
      ink.globalCompositeOperation = 'source-over';
      ink.lineWidth = ratio / scale;
      ink.strokeStyle = 'rgb(152 172 181 / .55)';
      ink.stroke(shore);
      return out.transferToImageBitmap?.() ?? out;
    },
  };
}

/** Works through the latest list of patches it was given, and hands over each as soon as it is done. */
export function createShop(deliver) {
  const maker = createMaker();
  const { port1, port2 } = new MessageChannel();
  const breath = () => new Promise((resolve) => { port1.onmessage = resolve; port2.postMessage(0); }); // lets a newer list in
  let list = [];
  let busy = false;
  return async (jobs) => {
    list = jobs;
    for (const job of jobs) maker.expect(job);
    if (busy) return;
    busy = true;
    while (list.length) {
      const job = list.shift();
      try { deliver(job.key, await maker.make(job)); } catch (error) { console.warn('terrain:', error); deliver(job.key, null); }
      await breath();
    }
    busy = false;
  };
}
