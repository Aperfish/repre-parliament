// Makes the pictures in public/survey/: places seen from above block by block, out of what Xaero's World Map has kept
// on the computer of somebody who was there. Run by hand when a place has changed:
//   node dev/survey.mjs <folder with the regions, such as .../null/mw$1873175241> <jar of the game, same version>
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { LEVELS, SURVEYS, TILE } from '../public/survey.js';
import { createColors } from './block-colors.mjs';
import { readRegion, unzip } from './xaero-region.mjs';

const REGION = 512;
const FADE = 20; // blocks over which it comes apart into dots, at the rim and where nobody has been
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5];
const [regions, jar] = process.argv.slice(2);
if (!jar) { console.error('node dev/survey.mjs <folder with the regions> <jar of the game>'); process.exit(1); }
const colorOf = createColors(unzip(readFileSync(jar)));
const name = ({ state }) => state.Name.replace('minecraft:', '');

/** How much of what lies beneath a thing one sees through is hidden by it. */
function hides({ deep, ...one }, { cover }) {
  const kind = name(one);
  if (kind === 'water') return Math.min(0.92, 0.55 + deep * 0.05);
  if (/slime|honey/.test(kind)) return 0.85;
  return Math.max(0.35, cover) * 0.9;
}

/**
 * At most 256 colours that come close to all of `rgba`, and which of them every pixel gets. The colours are parted at
 * the mean of what they differ in most, those first that are furthest from being one.
 */
function palette(rgba) {
  const counts = new Map();
  for (let i = 0; i < rgba.length; i += 4) { const key = rgba.readUInt32BE(i); counts.set(key, (counts.get(key) ?? 0) + 1); }
  const colours = [...counts].map(([key, n]) => ({ key, n, at: [key >>> 24, key >>> 16 & 255, key >>> 8 & 255, key & 255] }));
  const box = (list) => {
    const n = list.reduce((m, c) => m + c.n, 0);
    const mean = [0, 1, 2, 3].map((k) => list.reduce((m, c) => m + c.at[k] * c.n, 0) / n);
    const apart = [0, 1, 2, 3].map((k) => list.reduce((m, c) => m + (c.at[k] - mean[k]) ** 2 * c.n, 0));
    const widest = apart.indexOf(Math.max(...apart));
    return { list, mean, widest, off: apart[widest] };
  };
  const boxes = [box(colours)];
  while (boxes.length < 256) {
    const worst = boxes.reduce((m, one) => (one.off > m.off ? one : m));
    if (worst.off < 1e-6) break;
    const low = worst.list.filter((c) => c.at[worst.widest] <= worst.mean[worst.widest]);
    boxes.splice(boxes.indexOf(worst), 1, box(low), box(worst.list.filter((c) => !low.includes(c))));
  }
  const found = boxes.map(({ mean }) => mean.map(Math.round));
  const nearest = new Map(colours.map(({ key, at }) => {
    const far = found.map((one) => one.reduce((m, v, k) => m + (v - at[k]) ** 2, 0));
    return [key, far.indexOf(Math.min(...far))];
  }));
  return { colours: found, pixels: Buffer.from(Array.from({ length: rgba.length / 4 }, (_, i) => nearest.get(rgba.readUInt32BE(i * 4)))) };
}
function png(w, h, rgba) {
  const { colours, pixels } = palette(Buffer.from(rgba.map((v, i) => (rgba[i | 3] ? Math.round(v) : 0))));
  const rows = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y += 1) pixels.copy(rows, y * (w + 1) + 1, y * w, (y + 1) * w);
  const part = (type, body) => {
    const all = Buffer.concat([Buffer.alloc(4), Buffer.from(type), body, Buffer.alloc(4)]);
    all.writeUInt32BE(body.length);
    all.writeUInt32BE(crc32(all.subarray(4, -4)), all.length - 4);
    return all;
  };
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 3, 0, 0, 0]);
  head.writeUInt32BE(w);
  head.writeUInt32BE(h, 4);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', head), part('PLTE', Buffer.from(colours.flatMap((c) => c.slice(0, 3)))),
    part('tRNS', Buffer.from(colours.map((c) => c[3]))), part('IDAT', deflateSync(rows, { level: 9, memLevel: 9 })), part('IEND', Buffer.alloc(0))]);
}

/** Every column of a place, or a hole where nobody has been. */
function survey({ x, z, w, h }) {
  const columns = new Array(w * h);
  for (let a = Math.floor(x / REGION); a * REGION < x + w; a += 1) for (let b = Math.floor(z / REGION); b * REGION < z + h; b += 1) {
    const file = join(regions, `${a}_${b}.zip`);
    if (!existsSync(file)) { console.log(`nothing is known of region ${a} ${b}`); continue; }
    readRegion(readFileSync(file), (i, j, column) => {
      const [left, top] = [a * REGION + i - x, b * REGION + j - z];
      if (left >= 0 && top >= 0 && left < w && top < h) columns[top * w + left] = column;
    });
  }
  return columns;
}

/** For every column how many blocks it is to the nearest one not known, or to the rim. */
function inward({ w, h }, columns) {
  const far = new Uint16Array((w + 2) * (h + 2));
  const at = (i, j) => (j + 1) * (w + 2) + i + 1;
  const pass = (k, next) => { if (far[k]) far[k] = Math.min(far[k], ...next.map((d) => far[k + d] + 1)); };
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) far[at(i, j)] = columns[j * w + i] ? 60_000 : 0;
  for (let j = 0; j < h; j += 1) for (let i = 0; i < w; i += 1) pass(at(i, j), [-1, -w - 3, -w - 2, -w - 1]);
  for (let j = h - 1; j >= 0; j -= 1) for (let i = w - 1; i >= 0; i -= 1) pass(at(i, j), [1, w + 1, w + 2, w + 3]);
  return (i, j) => far[at(i, j)];
}

/** One pixel for a block, as four numbers each. */
function paint({ w, h }, columns) {
  const rgba = new Float32Array(w * h * 4);
  const rim = inward({ w, h }, columns);
  const unknown = new Set();
  let bare = 0;
  for (let k = 0; k < w * h; k += 1) {
    const column = columns[k];
    const [i, j] = [k % w, Math.floor(k / w)];
    if (!column) { bare += 1; continue; }
    if ((rim(i, j) - 0.5) / FADE < (BAYER[(j & 3) * 4 + (i & 3)] + 0.5) / 16) continue;
    const ground = colorOf(column.state, column.biome);
    if (!ground) { unknown.add(name(column)); continue; }
    // Lit from the north-west: what stands higher than its neighbours there is bright, what lies lower in the shade.
    const [north, corner] = [columns[k - w] ?? column, (i && columns[k - w - 1]) || column];
    const light = 1 + Math.max(-0.32, Math.min(0.18, (column.height - north.height) * 0.06 + (column.height - corner.height) * 0.03));
    let rgb = ground.rgb.map((v) => v * light);
    for (const one of column.over.toReversed()) { // the lowest first
      const seen = colorOf(one.state, column.biome);
      if (!seen) { unknown.add(name(one)); continue; }
      const much = hides(one, seen);
      rgb = rgb.map((v, c) => v * (1 - much) + seen.rgb[c] * much);
    }
    rgba.set([...rgb.map((v) => Math.min(255, v)), 255], k * 4);
  }
  console.log(bare ? `${bare} columns not known (${(bare / w / h * 100).toFixed(1)} %)` : 'every column known', unknown.size ? `no colour for ${[...unknown].join(', ')}` : '');
  return rgba;
}

/** The same with `by` × `by` blocks in one pixel. */
function shrink({ w, h }, rgba, by) {
  if (by === 1) return { w, h, rgba };
  const [wide, high] = [Math.ceil(w / by), Math.ceil(h / by)];
  const out = new Float32Array(wide * high * 4);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const sum = [0, 0, 0, 0];
    for (let b = y * by; b < Math.min(h, (y + 1) * by); b += 1) for (let a = x * by; a < Math.min(w, (x + 1) * by); a += 1) {
      const k = (b * w + a) * 4;
      if (rgba[k + 3]) { sum[0] += rgba[k]; sum[1] += rgba[k + 1]; sum[2] += rgba[k + 2]; sum[3] += 1; }
    }
    if (sum[3]) out.set([sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3], Math.round(sum[3] / by / by * 255)], (y * wide + x) * 4);
  }
  return { w: wide, h: high, rgba: out };
}

const out = new URL('../public/survey/', import.meta.url);
rmSync(out, { recursive: true, force: true });
for (const place of SURVEYS) {
  const all = paint(place, survey(place));
  for (const by of LEVELS) {
    const { w, h, rgba } = shrink(place, all, by);
    const folder = new URL(`${place.name}/${by}/`, out);
    mkdirSync(folder, { recursive: true });
    const sizes = [];
    for (let b = 0; b * TILE < h; b += 1) for (let a = 0; a * TILE < w; a += 1) {
      const [wide, high] = [Math.min(TILE, w - a * TILE), Math.min(TILE, h - b * TILE)];
      const tile = new Float32Array(wide * high * 4);
      for (let y = 0; y < high; y += 1) { const from = ((b * TILE + y) * w + a * TILE) * 4; tile.set(rgba.subarray(from, from + wide * 4), y * wide * 4); }
      const picture = png(wide, high, tile);
      sizes.push(picture.length);
      writeFileSync(new URL(`${a}-${b}.png`, folder), picture);
    }
    console.log(`${place.name}/${by}`, `${w}×${h}`, `${sizes.length} tiles, ${Math.round(sizes.reduce((m, v) => m + v, 0) / 1024)} KB, the largest ${Math.round(Math.max(...sizes) / 1024)} KB`);
  }
}
