// Makes public/coast/: how much of each square of the overworld is sea, for the coastline on the map of the machines.
// The server's map lists for every biome the 64-block squares it occurs in, the whole world over. That is about 46 MB
// to fetch, so it is done by hand when the world has grown, not by the site:
//   node dev/coast.mjs            fetches the lists, one after another
//   node dev/coast.mjs <folder>   uses the ones saved there as <biome>.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { FILES, OUTSIDE, SIDE } from '../public/coast.js';

const SOURCE = 'https://map.zenoxs.cn/api/v1/ext/tsldatapack';
const SQUARE = 64;
const UNDERGROUND = /:(lush|dripstone|sulfur)_caves$|:deep_dark$/;
const folder = process.argv[2];
const get = async (path) => { const res = await fetch(`${SOURCE}/${path}`, { headers: { 'User-Agent': 'repre-parliament' } }); if (!res.ok) throw new Error(`${path}: ${res.status}`); return res.json(); };

const { biomes, biomeGridBlocks } = (folder ? JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) : await get('manifest.json')).maps.world;
if (biomeGridBlocks !== SQUARE) throw new Error(`squares of ${biomeGridBlocks} blocks, not ${SQUARE}`);
const n = SIDE / SQUARE;
const seen = new Uint8Array(n * n); // 1 land, 2 sea, 3 both, 4 only what lies underground, which happens far inland
let outside = 0;
for (const { id, key } of biomes) {
  const { cells } = folder ? JSON.parse(readFileSync(join(folder, `${id.replace(/\W/g, '_')}.json`), 'utf8')) : await get(`data/world/biomes/${key}.json`);
  const kind = /ocean$/.test(id) ? 2 : UNDERGROUND.test(id) ? 4 : 1;
  for (const [x, z] of cells) {
    const [i, j] = [x + n / 2, z + n / 2];
    if (i < 0 || j < 0 || i >= n || j >= n) outside += 1; else seen[j * n + i] |= kind;
  }
  if (!folder) await new Promise((resolve) => { setTimeout(resolve, 400); });
}
// In halves: 0 land, 1 a shore, 2 sea. Squares without any biome lie beyond the border of the world.
const sea = seen.map((v) => [0, 0, 2, 1][v & 3]);
mkdirSync(new URL('../public/coast/', import.meta.url), { recursive: true });
for (const [square, name] of FILES) {
  const by = square / SQUARE;
  const side = SIDE / square;
  const out = new Uint8Array(side * side);
  for (let j = 0; j < side; j += 1) for (let i = 0; i < side; i += 1) {
    let [sum, known] = [0, 0];
    for (let b = 0; b < by; b += 1) for (let a = 0; a < by; a += 1) { const k = (j * by + b) * n + i * by + a; if (seen[k]) { known += 1; sum += sea[k]; } }
    out[j * side + i] = known * 2 < by * by ? OUTSIDE : Math.round((sum / known / 2) * 8); // eighths are enough to place the line between two squares
  }
  const packed = gzipSync(out, { level: 9 });
  writeFileSync(new URL(`../public/coast/${name}`, import.meta.url), packed);
  console.log(name, side, 'squares wide,', packed.length, 'bytes');
}
const known = seen.reduce((sum, v) => sum + (v > 0), 0);
console.log('squares', known, '| left out', outside, '| sea', Math.round(100 * sea.reduce((sum, v) => sum + v, 0) / 2 / known), '%');
