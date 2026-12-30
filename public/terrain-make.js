// The map is printed in patches. Files have three byte planes: sea in eighths, relative
// height (from the biome, not a survey), and land cover. Finer views interpolate the last grid.
import THERE from './terrain-tiles.js';

export const SIDE = 202752; // blocks: a whole world and a little beyond its border, around 0, 0
export const SQUARES = [64, 128, 256, 512, 1024]; // blocks to a square
export const TILE = 198; // squares to a side of a file
export const OUTSIDE = 9; // beyond the border of the world
export const SEA = 4; // eighths, from which on it is sea
export const PATCH = 66; // squares to a side of one picture
const RIM = 5; // squares around it that are drawn along, for what reaches over from them
const SHAPES = 90; // patches kept as paths and heights, for another scale

// Stable indices on disk. Zero means no land cover (sea, void or beyond the map).
export const COLORS = {
  none: '#000000', grass: '#bde875', forest: '#76c85b', taiga: '#67b78b', jungle: '#37b26a', swamp: '#a3b464',
  sand: '#ead28c', savanna: '#c1b55a', mesa: '#ff8956', stone: '#bdc1be', snow: '#eef3eb',
  cherry: '#f3aebb', mushroom: '#df8ecc', river: '#579abe', ice: '#b3dae4',
  wastes: '#ff805f', crimson: '#ff455f', warped: '#44e1cb', basalt: '#b5aeba', soul: '#ddac81',
  end: '#e6e2ab', crystal: '#d2b67e',
};
const paints = Object.values(COLORS);
const rgba = paints.map((hex) => {
  const value = parseInt(hex.slice(1), 16);
  return [value >> 16, (value >> 8) & 255, value & 255, 255];
});

/**
 * Draws the coast through a field of `n` by `n` cells, given by the eighths of sea at its (n + 1)² corners: `dry` gets
 * the land, `shore` the line between it and the sea. Both lie as if the first corner were at `x0`, `y0`; a line passes
 * between two corners nearer to the one that is the more mixed. For contours, omit dry and pass the height as level.
 */
export function trace(wet, n, x0, y0, { dry, shore }, level = SEA) {
  const [x, c, inside] = [new Float64Array(8), new Float32Array(4), [false, false, false, false]];
  for (let j = 0; j < n; j += 1) {
    let run = -1; // where a row of cells that are all land began
    for (let i = 0; i <= n; i += 1) {
      let count = 0;
      if (i < n) {
        const k = j * (n + 1) + i;
        c[0] = wet[k]; c[1] = wet[k + 1]; c[2] = wet[k + n + 2]; c[3] = wet[k + n + 1];
        if (!dry && !Number.isFinite(c[0] + c[1] + c[2] + c[3])) continue;
        for (let q = 0; q < 4; q += 1) { inside[q] = c[q] < level; if (inside[q]) count += 1; }
      }
      if (count === 4 && run < 0) run = i;
      if (count < 4 && run >= 0) { dry?.rect(x0 + run, y0 + j, i - run, 1); run = -1; }
      if (count === 0 || count === 4) continue;
      let [found, first] = [0, true];
      const to = (px, py) => { if (first) dry?.moveTo(px, py); else dry?.lineTo(px, py); first = false; };
      for (let q = 0; q < 4; q += 1) {
        const r = (q + 1) % 4;
        const [ax, ay, bx, by] = [q === 1 || q === 2 ? 1 : 0, q > 1 ? 1 : 0, r === 1 || r === 2 ? 1 : 0, r > 1 ? 1 : 0];
        if (inside[q]) to(x0 + i + ax, y0 + j + ay);
        if (inside[q] === inside[r]) continue;
        const t = dry && (c[q] === OUTSIDE || c[r] === OUTSIDE) ? 0.5 : Math.min(0.96, Math.max(0.04, (level - c[q]) / (c[r] - c[q])));
        x[found] = x0 + i + ax + (bx - ax) * t;
        x[found + 1] = y0 + j + ay + (by - ay) * t;
        to(x[found], x[found + 1]);
        found += 2;
      }
      dry?.closePath();
      if (dry && c.includes(OUTSIDE)) continue; // the end of the world is no shore
      const turn = found === 8 && inside[0] ? 6 : 0; // four crossings: the line goes round each of the two dry corners
      for (let q = 0; q < found; q += 4) { const [a, b] = [(q + turn) % found, (q + 2 + turn) % found]; shore.moveTo(x[a], x[a + 1]); shore.lineTo(x[b], x[b + 1]); }
    }
  }
}

/** The finest data at any place, rounded off: a smooth surface through three squares by three of what `pick` finds there. */
export function rounded({ side, wet }, pick, bx, bz, outside) {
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
/**
 * The same for `n` by `n` places `step` cells apart from `u0`, `v0` on, first along the rows and then down them. Null where
 * the world ends within reach, as there every place has to be looked at by itself.
 */
export function roundedField({ side, wet }, pick, u0, v0, step, n) {
  const along = (from) => Array.from({ length: n }, (_, i) => { const u = from + i * step; const c = Math.round(u); const s = u - c; return [c, 0.5 * (0.5 - s) ** 2, 0.75 - s * s, 0.5 * (0.5 + s) ** 2]; });
  const [columns, rows] = [along(u0), along(v0)];
  const [left, right, top, bottom] = [columns[0][0] - 1, columns.at(-1)[0] + 1, rows[0][0] - 1, rows.at(-1)[0] + 1];
  if (left < 0 || top < 0 || right >= side || bottom >= side) return null;
  const wide = right - left + 1;
  const cells = new Float32Array(wide);
  const across = new Float32Array((bottom - top + 1) * n);
  for (let j = top; j <= bottom; j += 1) {
    for (let i = 0; i < wide; i += 1) { const k = j * side + left + i; if (wet[k] === OUTSIDE) return null; cells[i] = pick(k); }
    for (let i = 0; i < n; i += 1) { const [c, a, b, d] = columns[i]; across[(j - top) * n + i] = a * cells[c - left - 1] + b * cells[c - left] + d * cells[c - left + 1]; }
  }
  const out = new Float32Array(n * n);
  for (let j = 0; j < n; j += 1) { const [c, a, b, d] = rows[j]; const k = (c - top) * n; for (let i = 0; i < n; i += 1) out[j * n + i] = a * across[k - n + i] + b * across[k + i] + d * across[k + n + i]; }
  return out;
}
// Between measured cells, vote by bilinear weight. Never interpolate the palette indices.
// Keep the nearest dry colour at the coast, even where the coarser outline covers a sea cell.
function coverNear(grid, u, v) {
  const { side, kind } = grid;
  const x = Math.floor(u);
  const z = Math.floor(v);
  if (x < 0 || z < 0 || x + 1 >= side || z + 1 >= side) return 0;
  const k = z * side + x;
  const a = kind[k], b = kind[k + 1], c = kind[k + side], d = kind[k + side + 1];
  if (a === b && a === c && a === d) return a;
  const s = u - x, t = v - z;
  const weight = (id) => id ? (1 - t) * ((a === id ? 1 - s : 0) + (b === id ? s : 0))
    + t * ((c === id ? 1 - s : 0) + (d === id ? s : 0)) : 0;
  const top = weight(a) > weight(b) ? a : b;
  const bottom = weight(c) > weight(d) ? c : d;
  return weight(top) > weight(bottom) ? top : bottom;
}

// The only continuous surface is the paper. The same neutral ink lies between all
// marks, including at tile edges where an older zoom layer might still be underneath.
const PAPER = '#101116';
export const WATER = ['#598cd7', '#599ce3', '#59acec', '#65bef6', '#80d7ff'];
export const VOID = '#9674d6';

// Smooth the estimates before tracing. The complete filter footprint is inside RIM,
// so a line that leaves one patch arrives in its neighbour at the same angle.
function soften(field, n, radius) {
  const tmp = new Float32Array(field.length);
  for (let pass = 0; pass < 2; pass += 1) {
    const from = pass ? tmp : field, to = pass ? field : tmp;
    for (let y = 0; y < n; y += 1) {
      let sum = 0, count = 0;
      for (let x = 0; x < n + radius; x += 1) {
        const add = from[y * n + x], remove = from[y * n + x - 2 * radius - 1];
        if (x < n && Number.isFinite(add)) { sum += add; count += 1; }
        if (x > 2 * radius && Number.isFinite(remove)) { sum -= remove; count -= 1; }
        if (x >= radius) to[(x - radius) * n + y] = Number.isNaN(from[y * n + x - radius]) ? NaN : sum / count;
      }
    }
  }
}

// Start each lattice at the world origin. Include centres just outside the canvas
// so both halves of a dot on an edge have exactly the same size and hue.
function dots(ink, { a, b, size, ratio, world }, { field, n, kinds }) {
  const end = world === 'world_the_end', nether = world === 'world_nether';
  const x0 = a * size, y0 = b * size;
  const sample = (p) => Math.floor(p * PATCH * 2 / size) + 2 * RIM;
  function lattice(water, spacing, opacity) {
    const pitch = Math.round(spacing * ratio);
    const paths = new Map();
    for (let row = Math.floor(y0 / pitch); row <= Math.ceil((y0 + size) / pitch); row += 1) {
      const y = row * pitch - y0;
      const offset = row % 2 * pitch / 2;
      for (let col = Math.floor((x0 - offset) / pitch); col <= Math.ceil((x0 + size - offset) / pitch); col += 1) {
        const x = col * pitch + offset - x0;
        const k = sample(y) * n + sample(x);
        const h = field[k];
        if (!Number.isFinite(h) || (h < 0) !== water) continue;
        const depth = Math.min(4, Math.max(0, Math.round((h + 10) / 2)));
        const colour = water ? (end ? VOID : WATER[depth]) : paints[kinds[k]];
        const radius = ratio * (water ? (end ? 0.73 : 0.64 + depth * 0.10) : 0.60 + Math.min(h, 22) * 0.023);
        if (!paths.has(colour)) paths.set(colour, new Path2D());
        const path = paths.get(colour);
        path.moveTo(x + radius, y);
        path.arc(x, y, radius, 0, Math.PI * 2);
      }
    }
    ink.globalAlpha = opacity;
    for (const [colour, path] of paths) {
      ink.fillStyle = colour;
      ink.fill(path);
    }
  }
  if (!nether) lattice(true, end ? 23 : 14, 0.50);
  lattice(false, nether ? 13 : 10, nether ? 0.46 : 0.53);
  ink.globalAlpha = 1;
}

function print(ink, job, shape) {
  const { size, ratio, square, a, b, world } = job;
  const { lines, shore, depths, dye } = shape;
  const scale = size / PATCH;
  const unit = scale / 2;
  ink.fillStyle = PAPER;
  ink.fillRect(0, 0, size, size);
  dots(ink, job, shape);

  // The palette is a brush for contour strokes only. Never draw it onto the map.
  ink.save();
  ink.scale(unit, unit);
  ink.translate(-2 * RIM, -2 * RIM);
  ink.lineCap = ink.lineJoin = 'round';
  const stroke = (path, colour, width, opacity) => {
    ink.strokeStyle = colour;
    ink.globalAlpha = opacity;
    ink.lineWidth = width * ratio / unit;
    ink.stroke(path);
  };
  stroke(depths, '#66baff', 0.85, 0.32);
  stroke(lines, ink.createPattern(dye, 'no-repeat'), world === 'world_nether' ? 1.35 : 1.1, 0.56);
  stroke(shore, world === 'world_the_end' ? COLORS.end : '#eddfae', 1.15, 0.60);
  ink.restore();

  // At walking distance, show Minecraft's actual chunk boundaries. Start the stroke
  // inside each chunk, so a boundary coincident with a patch edge is printed exactly once.
  const chunk = 16 * scale / square;
  if (chunk >= 32 * ratio) {
    ink.resetTransform();
    ink.fillStyle = 'rgb(255 255 240 / .22)';
    const boundaries = (index, draw) => {
      const first = index * PATCH * square / 16;
      for (let k = Math.ceil(first); k < first + PATCH * square / 16; k += 1) draw(Math.round((k - first) * chunk));
    };
    boundaries(a, (x) => ink.fillRect(x, 0, ratio, size));
    boundaries(b, (y) => ink.fillRect(0, y, size, ratio));
  }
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
    if (!grids.has(key)) { const side = SIDE / square; grids.set(key, { key, world, square, side, across: side / TILE, wet: new Uint8Array(side * side).fill(world === 'world_the_end' ? 2 * SEA : OUTSIDE), kind: new Uint8Array(side * side), high: new Uint8Array(side * side), tiles: new Map() }); }
    return grids.get(key);
  };
  const tileOf = (grid, a, b) => {
    const name = `${a}-${b}`;
    if (!grid.tiles.has(name)) {
      grid.tiles.set(name, load(`${grid.world}/${grid.square}/${name}`).then((tile) => {
        for (let j = 0; j < TILE; j += 1) {
          const to = (b * TILE + j) * grid.side + a * TILE;
          grid.wet.set(tile.subarray(j * TILE, (j + 1) * TILE), to);
          grid.kind.set(tile.subarray((2 * TILE + j) * TILE, (2 * TILE + j + 1) * TILE), to);
          grid.high.set(tile.subarray((TILE + j) * TILE, (TILE + j + 1) * TILE), to);
        }
      }).catch((error) => { console.warn('terrain:', error.message); })); // then there is a hole in the map
    }
    return grid.tiles.get(name);
  };
  /** Load the entire smoothing and interpolation margin before building any paths. */
  function sources({ world, square, a, b }) {
    const grid = gridOf(world, Math.max(SQUARES[0], square));
    const waits = [];
    const tile = (squares) => Math.min(grid.across - 1, Math.max(0, Math.floor(squares * square / grid.square / TILE)));
    const margin = RIM + 2 * grid.square / square;
    for (let j = tile(b * PATCH - margin); j <= tile((b + 1) * PATCH + margin); j += 1) {
      for (let i = tile(a * PATCH - margin); i <= tile((a + 1) * PATCH + margin); i += 1) {
        if (THERE[world]?.[grid.square]?.[j * grid.across + i] === '1') waits.push(tileOf(grid, i, j));
      }
    }
    return { grid, there: Promise.all(waits) };
  }

  function shape(grid, square, a, b) {
    const key = `${grid.key} ${square} ${a} ${b}`;
    const known = shapes.get(key);
    if (known) return known;
    // One sample per half-square. Positive values are relative land heights, negative
    // values represent depth. Zero is the shoreline, not a measured elevation.
    const n = 2 * (PATCH + 2 * RIM);
    const field = new Float32Array(n * n);
    const end = grid.world === 'world_the_end';
    const nether = grid.world === 'world_nether';
    const kinds = new Uint8Array(n * n);
    const fallback = paints.indexOf(end ? COLORS.end : COLORS.sand);
    const [dye, brush] = sheet(n, n);
    const palette = brush.createImageData(n, n);
    const smooth = square < 2 * SQUARES[0];
    let low = Infinity, high = -Infinity;
    const relief = (k) => {
      if (nether) return grid.high[k];
      // Move a mixed cell nearer to the shoreline than a purely dry or wet one.
      const distance = Math.max(0.25, Math.abs(grid.wet[k] - SEA) / SEA);
      if (grid.wet[k] >= SEA) return -distance * (end ? 8 : Math.max(2, 12 - grid.high[k]));
      return distance * (end ? 14 : Math.max(2, grid.high[k] - 8));
    };
    const first = (at) => (at * PATCH - RIM + 0.25) * square / grid.square - 0.5;
    const quick = smooth ? roundedField(grid, relief, first(a), first(b), square / 2 / grid.square, n) : null;
    for (let j = 0; j < n; j += 1) for (let i = 0; i < n; i += 1) {
      const x = (a * PATCH - RIM + (i + 0.5) / 2) * square;
      const z = (b * PATCH - RIM + (j + 0.5) / 2) * square;
      const u = x / grid.square, v = z / grid.square;
      const k = Math.floor(v) * grid.side + Math.floor(u);
      const to = j * n + i;
      if (u < 0 || v < 0 || u >= grid.side || v >= grid.side || grid.wet[k] === OUTSIDE) {
        field[to] = NaN;
        continue;
      }
      const h = quick ? quick[to] : smooth ? rounded(grid, relief, x - SIDE / 2, z - SIDE / 2, 0) : relief(k);
      field[to] = h;
      low = Math.min(low, h); high = Math.max(high, h);
      const id = smooth ? coverNear(grid, u - 0.5, v - 0.5) : grid.kind[k];
      kinds[to] = id || fallback;
      palette.data.set(rgba[kinds[to]], to * 4);
    }
    brush.putImageData(palette, 0, 0);
    const roomy = square < SQUARES[0]; // closer than the data there is space for more lines
    soften(field, n, roomy ? 1 : 2);
    if (!roomy) soften(field, n, 2);
    const shore = new Path2D(), lines = new Path2D(), depths = new Path2D();
    const contour = (level, path) => {
      if (low < level && high >= level) trace(field, n - 1, 0.5, 0.5, { shore: path }, level);
    };
    if (!nether) contour(0, shore);
    if (!nether && !end) for (const level of (roomy ? [-7.5, -4.5, -2.5] : smooth ? [-6.5, -3] : [-6.5])) contour(level, depths);
    const levels = end ? [9.5] : nether ? [7.5, 10.5, 13.5, 16.5, 19.5, 21.5, 23.5, 25.5, 27.5]
      : roomy ? [3.5, 7.5, 11.5, 15.5, 19.5] : [5.5, 11.5, 17.5];
    for (const level of levels) contour(level, lines);
    return shapes.set(key, { n, field, kinds, dye, shore, lines, depths });
  }
  return {
    /** Sees to it that the data for this patch is on its way. */
    expect: (job) => { sources(job); },
    /** One patch as a picture of `size` pixels to a side, for a screen with `ratio` pixels to one of the page. */
    async make(job) {
      const { square, a, b, size } = job;
      const { grid, there } = sources(job);
      await there;
      const [out, ink] = sheet(size, size);
      print(ink, job, shape(grid, square, a, b));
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
