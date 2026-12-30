// The map is printed in patches. Files have three byte planes: sea in eighths, relative
// height (from the biome, not a survey), and land cover. Finer views interpolate the last grid.
import THERE from './terrain-tiles.js';

export const SIDE = 202752; // blocks: a whole world and a little beyond its border, around 0, 0
export const SQUARES = [64, 128, 256, 512, 1024]; // blocks to a square
export const TILE = 198; // squares to a side of a file
export const OUTSIDE = 9; // beyond the border of the world
export const SEA = 4; // eighths, from which on it is sea
export const PATCH = 66; // squares to a side of one picture
const RIM = 2; // squares around it that are drawn along, for what reaches over from them
const SHAPES = 90; // patches kept as paths and heights, for another scale

// Stable indices on disk. Zero means no land cover (sea, void or beyond the map).
export const COLORS = {
  none: '#000000', grass: '#a1bd64', forest: '#659852', taiga: '#518166', jungle: '#367642', swamp: '#737e4b',
  sand: '#ead28c', savanna: '#c1b55a', mesa: '#d37d48', stone: '#96968a', snow: '#eef3eb',
  cherry: '#f3aebb', mushroom: '#ae829e', river: '#579abe', ice: '#b3dae4',
  wastes: '#9f4339', crimson: '#80253b', warped: '#258983', basalt: '#66616a', soul: '#947561',
  end: '#e6e2ab', crystal: '#bbb18f',
};
const paints = Object.values(COLORS).map((hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)));

const endStone = Object.keys(COLORS).indexOf('end');
const woods = new Set(['forest', 'taiga', 'jungle', 'swamp'].map((name) => Object.keys(COLORS).indexOf(name)));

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

const ocean = [[41, 74, 109], [44, 82, 118], [48, 90, 126], [53, 99, 135], [61, 113, 144]];
const abyss = [31, 24, 50];
const beach = [209, 196, 132];

// Halftone on water, opposed hatching on high ground and woodland. The origin is the world's
// upper left, in device pixels of this layer. No phase reset at a patch, file or viewport edge.
function print(ink, { world, square, size, a, b, ratio }, { n, land, depth, screen, dry, shore, contours }) {
  const end = world === 'world_the_end';
  const face = ink.createImageData(size, size);
  const sea = ink.createImageData(size, size);
  const step = Math.round((end ? 14 : 10) * ratio);
  const pitch = Math.round(11 * ratio);
  const rows = new Int32Array(size);
  for (let i = 0; i < size; i += 1) rows[i] = Math.floor((i + 0.5) * PATCH * 2 / size) + RIM * 2;
  for (let j = 0; j < size; j += 1) {
    const y = b * size + j;
    const dy = (y % step + 0.5 - step / 2) / ratio;
    const offset = Math.floor(y / step) % 2 * Math.floor(step / 2);
    for (let i = 0; i < size; i += 1) {
      const x = a * size + i;
      const k = rows[j] * n + rows[i];
      const to = (j * size + i) * 4;
      const type = screen[k];
      const dx = ((x + offset) % step + 0.5 - step / 2) / ratio;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const stripe = ((x + type * y) % pitch + pitch) % pitch;
      const tint = type === 2 ? Math.max(0, 1.7 - dist) * 21 : type ? -32 * Math.min(1, Math.max(0, ratio - stripe)) : 0;
      face.data[to] = land[k * 3] + tint;
      face.data[to + 1] = land[k * 3 + 1] + tint;
      face.data[to + 2] = land[k * 3 + 2] + tint;
      face.data[to + 3] = 255;
      if (depth[k] < 0) continue;
      const base = end ? abyss : ocean[depth[k]];
      const radius = end ? 1.1 : 1.45 - depth[k] * 0.2;
      const dot = Math.min(1, Math.max(0, radius + 0.5 - dist)) * (end ? 54 : 44);
      sea.data[to] = base[0] + dot;
      sea.data[to + 1] = base[1] + dot;
      sea.data[to + 2] = base[2] + dot;
      sea.data[to + 3] = 255;
    }
  }
  ink.putImageData(sea, 0, 0);
  const [plate, pen] = sheet(size, size);
  pen.putImageData(face, 0, 0);
  const scale = size / PATCH;
  ink.setTransform(scale, 0, 0, scale, (0.5 - a * PATCH) * scale, (0.5 - b * PATCH) * scale);
  ink.lineCap = ink.lineJoin = 'round';
  const outline = (width, style) => {
    ink.lineWidth = Math.min(width * ratio / scale, 2 * RIM - 1);
    ink.strokeStyle = style;
    ink.stroke(shore);
  };
  const close = square <= 128 && scale / ratio >= 4;
  outline(close ? 11 : 7, end ? '#46335f' : 'rgb(149 221 222 / .34)');
  outline(close ? 8 : 4, end ? '#302345' : '#48809a');
  outline(close ? 4 : 2, end ? '#847493' : '#264950');
  ink.save();
  ink.clip(dry);
  ink.resetTransform();
  ink.drawImage(plate, 0, 0);
  ink.scale(scale / 2, scale / 2);
  ink.translate(-2 * RIM, -2 * RIM);
  ink.strokeStyle = 'rgb(33 30 26 / .48)';
  ink.lineWidth = ratio * 2 / scale;
  ink.stroke(contours);
  ink.restore();
  outline(close ? 1.3 : 0.65, end ? '#fff9c1' : '#efe7b6');

  // At walking distance, show Minecraft's actual chunk boundaries. Start the stroke
  // inside each chunk, so a boundary coincident with a patch edge is printed exactly once.
  const chunk = 16 * scale / square;
  if (chunk >= 32 * ratio) {
    ink.resetTransform();
    ink.globalCompositeOperation = 'source-atop';
    ink.fillStyle = 'rgb(255 255 240 / .22)';
    const lines = (index, draw) => {
      const first = index * PATCH * square / 16;
      for (let k = Math.ceil(first); k < first + PATCH * square / 16; k += 1) draw(Math.round((k - first) * chunk));
    };
    lines(a, (x) => ink.fillRect(x, 0, ratio, size));
    lines(b, (y) => ink.fillRect(0, y, size, ratio));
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
  /** What a patch is made of: a grid with its coast, one with its heights, twice as fine if there is one, and when both are there. */
  function sources({ world, square, a, b }) {
    const grid = gridOf(world, Math.max(SQUARES[0], square));
    const rock = square >= 256 ? grid : gridOf(world, Math.max(SQUARES[0], square / 2));
    const waits = [];
    for (const one of new Set([grid, rock])) {
      const tile = (squares) => Math.min(one.across - 1, Math.max(0, Math.floor(squares * square / one.square / TILE)));
      const margin = RIM + 2 * one.square / square; // interpolation can reach beyond a patch rim
      for (let j = tile(b * PATCH - margin); j <= tile((b + 1) * PATCH + margin); j += 1) for (let i = tile(a * PATCH - margin); i <= tile((a + 1) * PATCH + margin); i += 1) if (THERE[world]?.[one.square]?.[j * one.across + i] === '1') waits.push(tileOf(one, i, j));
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
    const onLand = (k) => (rock.wet[k] < SEA ? rock.high[k] : 9);
    for (let j = 0; j < n + 2; j += 1) for (let i = 0; i < n + 2; i += 1) {
      const [x, z] = [block(i0 + (i - 0.5) / 2), block(j0 + (j - 0.5) / 2)];
      let h;
      if (smooth) h = rounded(rock, onLand, x, z, 10);
      else {
        const [u, v] = [Math.floor((x + SIDE / 2) / rock.square), Math.floor((z + SIDE / 2) / rock.square)];
        h = u < 0 || v < 0 || u >= rock.side || v >= rock.side ? 10 : onLand(v * rock.side + u);
      }
      heights[j * (n + 2) + i] = h;
    }
    // A stepped wash over the biome colour. Use only differences in the estimated heights.
    const land = new Uint8ClampedArray(n * n * 3);
    const screen = new Int8Array(n * n);
    const depth = new Int8Array(n * n).fill(-1);
    const end = grid.world === 'world_the_end';
    const nether = grid.world === 'world_nether';
    const under = (k) => (grid.wet[k] >= SEA ? Math.min(10, grid.high[k]) : 10);
    for (let j = 0; j < n; j += 1) for (let i = 0; i < n; i += 1) {
      const c = (j + 1) * (n + 2) + i + 1;
      const to = j * n + i;
      const x = (i0 + (i + 0.5) / 2) * square;
      const z = (j0 + (j + 0.5) / 2) * square;
      const u = Math.floor(x / grid.square), v = Math.floor(z / grid.square);
      if (u < 0 || v < 0 || u >= grid.side || v >= grid.side) continue;
      const k = v * grid.side + u;
      if (grid.wet[k] === OUTSIDE) continue;
      const water = made ? rounded(grid, under, x - SIDE / 2, z - SIDE / 2, 10) : under(k);
      depth[to] = Math.max(0, Math.min(4, Math.round(water / 2) - 1));
      const id = smooth ? coverNear(rock, x / rock.square - 0.5, z / rock.square - 0.5)
        : rock.kind[Math.floor(z / rock.square) * rock.side + Math.floor(x / rock.square)];
      const base = id ? paints[id] : end ? paints[endStone] : beach;
      const slope = (heights[c + 1] - heights[c - 1] + heights[c + n + 2] - heights[c - n - 2]) * wide;
      const relief = Math.round(Math.min(3, Math.max(-4, slope * 0.38))) * 8;
      const h = heights[c];
      const tint = relief * (smooth ? 1 : 0.35) + (Math.floor(h / 4) - 3) * 2;
      for (let p = 0; p < 3; p += 1) land[to * 3 + p] = (end || nether ? base[p] : base[p] * 0.81 + 22) + tint;
      screen[to] = h >= 23 || end ? 1 : nether ? (h < 10 ? -1 : 2) : woods.has(id) ? -1 : 0;
    }
    // A few widely spaced contours only where the interpolated slopes have room.
    const contours = new Path2D();
    if (made && !end) for (const level of nether ? [10, 16, 21, 26] : [17, 22, 27]) {
      trace(heights, n + 1, -0.5, -0.5, { shore: contours }, level);
    }
    return shapes.set(key, { ...paths, contours, n, land, depth, screen });
  }
  return {
    /** Sees to it that the data for this patch is on its way. */
    expect: (job) => { sources(job); },
    /** One patch as a picture of `size` pixels to a side, for a screen with `ratio` pixels to one of the page. */
    async make(job) {
      const { square, a, b, size } = job;
      const { grid, rock, there } = sources(job);
      await there;
      const [out, ink] = sheet(size, size);
      print(ink, job, shape(grid, rock, square, a, b));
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
