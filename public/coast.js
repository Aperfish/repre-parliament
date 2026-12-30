// The coastline behind the map of the machines. dev/coast.mjs made the data out of the biomes on the server's own map:
// for every square of the overworld how much of it is sea, in eighths. Three files: one for all of it at once, small
// enough to be there with the page, and finer ones for looking closer.
export const SIDE = 202752; // blocks: the whole overworld and a little beyond its border, around 0, 0
export const FILES = [[1024, 'whole.gz'], [256, 'far.gz'], [64, 'near.gz']]; // [blocks to a square, file]
export const OUTSIDE = 9; // beyond the border of the world
const HALF = 4; // from here on it is sea
const COARSEST = 2048;
const CALM = 256; // squares from here on lose their specks
const FINE = 8; // pixels a square takes at least: fewer, and the coast draws more attention than the machines on it
const SPECK = 5; // islands and lakes of fewer squares are left out until one looks closer
export const PATCH = 32; // squares to a side of what is traced and kept at a time

/** The same with squares twice as wide. */
export function halve({ square, side, v }) {
  const n = side >> 1;
  const out = new Uint8Array(n * n);
  for (let j = 0; j < n; j += 1) for (let i = 0; i < n; i += 1) {
    const k = 2 * (j * side + i);
    const [a, b, c, d] = [v[k], v[k + 1], v[k + side], v[k + side + 1]];
    const unknown = (a === OUTSIDE) + (b === OUTSIDE) + (c === OUTSIDE) + (d === OUTSIDE);
    out[j * n + i] = unknown > 2 ? OUTSIDE : Math.round((a + b + c + d - unknown * OUTSIDE) / (4 - unknown));
  }
  return { square: 2 * square, side: n, v: out };
}

/** The same without its smallest islands and lakes. */
export function settle({ square, side, v }) {
  const out = v.slice();
  const seen = new Uint8Array(v.length);
  const found = new Int32Array(v.length);
  for (let start = 0; start < v.length; start += 1) {
    if (seen[start] || v[start] === OUTSIDE) continue;
    const wet = v[start] >= HALF;
    let count = 1;
    let edge = false; // what the end of the world cuts off may be larger than it looks
    found[0] = start;
    seen[start] = 1;
    for (let n = 0; n < count; n += 1) {
      const k = found[n];
      const x = k % side;
      for (let way = 0; way < 4; way += 1) {
        const next = way === 0 ? (x > 0 ? k - 1 : -1) : way === 1 ? (x < side - 1 ? k + 1 : -1) : way === 2 ? k - side : k + side;
        if (next < 0 || next >= v.length || v[next] === OUTSIDE) { edge = true; continue; }
        if (seen[next] || (v[next] >= HALF) !== wet) continue;
        seen[next] = 1;
        found[count] = next;
        count += 1;
      }
    }
    if (!edge && count < SPECK) for (let n = 0; n < count; n += 1) out[found[n]] = wet ? 0 : 2 * HALF;
  }
  return { square, side, v: out };
}

/**
 * Draws one patch: `land` gets the known world, `sea` the sea on it, `shore` the line between the two. Everything is in
 * squares, from the middle of the first; a line passes between two squares nearer to the one that is the more mixed.
 */
export function trace({ side, v }, a, b, { land, sea, shore }) {
  const [right, bottom] = [Math.min(side - 1, (a + 1) * PATCH), Math.min(side - 1, (b + 1) * PATCH)];
  const box = (pen, x0, y0, x1, y1) => { pen.moveTo(x0, y0); pen.lineTo(x1, y0); pen.lineTo(x1, y1); pen.lineTo(x0, y1); pen.closePath(); };
  /** The part of a cell where `inside` holds, and where its edges are crossed. */
  const cut = (pen, x, y, inside, cross) => {
    const corners = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]];
    const crossings = [];
    let first = true;
    const to = (p) => { if (first) pen.moveTo(...p); else pen.lineTo(...p); first = false; };
    for (let k = 0; k < 4; k += 1) {
      const next = (k + 1) % 4;
      if (inside[k]) to(corners[k]);
      if (inside[k] === inside[next]) continue;
      const t = cross(k, next);
      const p = [corners[k][0] + (corners[next][0] - corners[k][0]) * t, corners[k][1] + (corners[next][1] - corners[k][1]) * t];
      crossings.push(p);
      to(p);
    }
    pen.closePath();
    return crossings;
  };
  for (let y = b * PATCH; y < bottom; y += 1) {
    let run = -1; // where a row of cells that are all sea began
    let dry = -1; // the same for all that is known
    for (let x = a * PATCH; x <= right; x += 1) {
      const k = y * side + x;
      const c = x < right ? [v[k], v[k + 1], v[k + side + 1], v[k + side]] : [OUTSIDE, OUTSIDE, OUTSIDE, OUTSIDE];
      const known = c.map((n) => n !== OUTSIDE);
      const wet = c.map((n, i) => known[i] && n >= HALF);
      const [whole, full] = [known.every(Boolean), wet.every(Boolean)];
      if (whole && dry < 0) dry = x;
      if (!whole && dry >= 0) { box(land, dry, y, x, y + 1); dry = -1; }
      if (full && run < 0) run = x;
      if (!full && run >= 0) { box(sea, run, y, x, y + 1); run = -1; }
      if (x === right) break;
      if (!whole && known.some(Boolean)) cut(land, x, y, known, () => 0.5);
      if (full || !wet.some(Boolean)) continue;
      const points = cut(sea, x, y, wet, (i, j) => (known[i] && known[j] ? (HALF - c[i]) / (c[j] - c[i]) : 0.5));
      if (!whole) continue; // the end of the world is no shore
      const turn = wet[0] ? 0 : 3; // four crossings: the line goes round each of the two dry corners
      for (let i = 0; i < points.length; i += 2) {
        shore.moveTo(...points[(i + (points.length === 4 ? turn : 0)) % points.length]);
        shore.lineTo(...points[(i + 1 + (points.length === 4 ? turn : 0)) % points.length]);
      }
    }
  }
}

async function load(name) {
  const res = await fetch(new URL(`./coast/${name}`, import.meta.url));
  if (!res.ok) throw new Error(`${name}: ${res.status}`);
  return new Uint8Array(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

/** `redraw` is called when more of the coast has arrived. Without the data, or in an old browser, there is just none. */
export function createCoast(canvas, redraw) {
  const pen = canvas.getContext('2d');
  const loaded = new Map(); // what the files hold, by the width of the squares
  const grids = new Map(); // ready to be drawn
  const asked = new Set();
  const patches = new Map();
  let whole = { key: '' };
  let colours = null;
  const ask = ([square, name]) => {
    if (asked.has(name)) return;
    asked.add(name);
    load(name).then((v) => { loaded.set(square, { square, side: SIDE / square, v }); redraw(); }).catch((error) => console.warn('coast:', error.message));
  };
  /** Squares of this width, made when they are first needed. */
  const plain = (square) => { if (!loaded.has(square) && loaded.has(square / 2)) loaded.set(square, halve(plain(square / 2))); return loaded.get(square); };
  const gridOf = (square) => {
    if (!grids.has(square)) {
      const grid = plain(square);
      if (grid) grids.set(square, square < CALM ? grid : settle(grid)); // the fine ones keep every island
    }
    return grids.get(square);
  };
  const patch = (grid, a, b) => {
    const key = `${grid.square} ${a} ${b}`;
    if (!patches.has(key)) { const paths = { land: new Path2D(), sea: new Path2D(), shore: new Path2D() }; trace(grid, a, b, paths); patches.set(key, paths); }
    return patches.get(key);
  };
  return {
    clear() { pen.setTransform(1, 0, 0, 1, 0, 0); pen.clearRect(0, 0, canvas.width, canvas.height); },
    draw({ x, z, s }, [w, h]) {
      const ratio = Math.min(2, devicePixelRatio || 1);
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) { canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio); }
      this.clear();
      let square = FILES.at(-1)[0];
      while (square < COARSEST && square * s < FINE) square *= 2;
      const enough = FILES.findIndex(([width]) => width <= square);
      ask(FILES[0]);
      ask(FILES[enough]);
      const [there] = FILES.slice(0, enough + 1).findLast(([width]) => loaded.has(width)) ?? FILES[0];
      if (there > square) square = there; // until the finer one is here
      const grid = gridOf(square);
      if (!grid) return;
      const { side } = grid;
      const last = Math.ceil(side / PATCH) - 1;
      const range = (middle, pixels) => [-1, 1].map((way) => Math.min(last, Math.max(0, Math.floor(((middle + way * pixels / 2 / s + SIDE / 2) / square - 0.5) / PATCH))));
      const [[a0, a1], [b0, b1]] = [range(x, w), range(z, h)];
      const key = [square, a0, a1, b0, b1].join();
      if (whole.key !== key) { // one path for all of it, or the seams between the patches would show
        whole = { key, land: new Path2D(), sea: new Path2D(), shore: new Path2D() };
        for (let b = b0; b <= b1; b += 1) for (let a = a0; a <= a1; a += 1) for (const [name, path] of Object.entries(patch(grid, a, b))) whole[name].addPath(path);
      }
      if (!colours) { const style = getComputedStyle(canvas); colours = Object.fromEntries(['land', 'sea', 'shore'].map((name) => [name, style.getPropertyValue(`--${name}`)])); }
      const scale = s * square * ratio;
      const start = (middle, pixels) => ((square / 2 - SIDE / 2 - middle) * s + pixels / 2) * ratio;
      pen.setTransform(scale, 0, 0, scale, start(x, w), start(z, h));
      pen.fillStyle = colours.land;
      pen.fill(whole.land);
      pen.fillStyle = colours.sea;
      pen.fill(whole.sea);
      pen.strokeStyle = colours.shore;
      pen.lineWidth = 1.2 / s / square;
      pen.lineCap = 'round';
      pen.stroke(whole.shore);
    },
  };
}
