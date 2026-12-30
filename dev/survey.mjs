// Makes the pictures in public/survey/: places seen from above block by block, out of what Xaero's World Map has kept
// on the computer of somebody who was there. Run by hand when a place has changed:
//   node dev/survey.mjs <folder with the regions, such as .../null/mw$1873175241> <jar of the game, same version>
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32, deflateSync } from 'node:zlib';
import { SURVEYS } from '../public/survey.js';
import { createColors } from './block-colors.mjs';
import { readRegion, unzip } from './xaero-region.mjs';

const REGION = 512;
const FADE = 18; // blocks over which the rim comes apart into dots
/** Darker, but richer: the pale floors step back, the machines on them stand out, and the pins stay the brightest things. */
function tone(rgb) {
  const grey = rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11;
  return rgb.map((v) => Math.round(204 * (Math.min(255, Math.max(0, grey + (v - grey) * 1.35)) / 255) ** 1.5));
}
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

function png(w, h, rgba) {
  const rows = Buffer.alloc((w * 4 + 1) * h);
  // Every row says how it differs from the one above, which packs well where the ground is all the same.
  for (let y = 0; y < h; y += 1) {
    rows[y * (w * 4 + 1)] = y ? 2 : 0;
    for (let i = 0; i < w * 4; i += 1) rows[y * (w * 4 + 1) + 1 + i] = rgba[y * w * 4 + i] - (y ? rgba[(y - 1) * w * 4 + i] : 0);
  }
  const part = (type, body) => {
    const all = Buffer.concat([Buffer.alloc(4), Buffer.from(type), body, Buffer.alloc(4)]);
    all.writeUInt32BE(body.length);
    all.writeUInt32BE(crc32(all.subarray(4, -4)), all.length - 4);
    return all;
  };
  const head = Buffer.from([0, 0, 0, 0, 0, 0, 0, 0, 8, 6, 0, 0, 0]);
  head.writeUInt32BE(w);
  head.writeUInt32BE(h, 4);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), part('IHDR', head), part('IDAT', deflateSync(rows, { level: 9 })), part('IEND', Buffer.alloc(0))]);
}

const out = new URL('../public/survey/', import.meta.url);
mkdirSync(out, { recursive: true });
for (const { file, x, z, w, h } of SURVEYS) {
  const columns = new Array(w * h);
  for (let a = Math.floor(x / REGION); a * REGION < x + w; a += 1) for (let b = Math.floor(z / REGION); b * REGION < z + h; b += 1) {
    readRegion(readFileSync(join(regions, `${a}_${b}.zip`)), (i, j, column) => {
      const [left, top] = [a * REGION + i - x, b * REGION + j - z];
      if (left >= 0 && top >= 0 && left < w && top < h) columns[top * w + left] = column;
    });
  }
  const rgba = Buffer.alloc(w * h * 4);
  const unknown = new Set();
  let bare = 0;
  columns.forEach((column, k) => {
    const [i, j] = [k % w, Math.floor(k / w)];
    const rim = Math.min(i, j, w - 1 - i, h - 1 - j) + 0.5;
    if (rim / FADE < (BAYER[(j & 3) * 4 + (i & 3)] + 0.5) / 16) return;
    const ground = column && colorOf(column.state, column.biome);
    if (!ground) { if (column) unknown.add(name(column)); else bare += 1; return; }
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
    rgba.set([...tone(rgb), 255], k * 4);
  });
  const picture = png(w, h, rgba);
  writeFileSync(new URL(file, out), picture);
  console.log(file, `${w}×${h}`, `${Math.round(picture.length / 1024)} KB`, bare ? `${bare} columns not known` : '', unknown.size ? `no colour for ${[...unknown].join(', ')}` : '');
}
