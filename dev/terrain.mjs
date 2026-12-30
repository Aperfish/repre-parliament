// Makes public/terrain/, the land behind the map of the machines, out of the biomes on the server's own map: some 180 MB,
// taken in one after another. Run by hand when the border of the world has moved:
//   node dev/terrain.mjs [folder with what was downloaded before, or to keep it in]
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { COLORS, OUTSIDE, SEA, SIDE, SQUARES, TILE } from '../public/terrain-make.js';

const SOURCE = 'https://map.zenoxs.cn/api/v1/ext/tsldatapack';
const n = SIDE / SQUARES[0];
const UNDERGROUND = /_caves$|:deep_dark$/; // where nothing else is known, it lies below the highest mountains
/** How high the land stands, by what grows on it; the first that fits. Of the sea: how far below. */
const HIGH = [[/deep_.*ocean/, 1], [/warm_ocean/, 5], [/ocean/, 4], [/river/, 2], [/beach|swamp/, 5], [/mushroom|old_growth/, 8], [/windswept/, 11], [/savanna_plateau|badlands/, 10], [/peaks/, 15], [/slopes/, 13], [/meadow|cherry|grove$/, 10], [/plains|desert|savanna/, 6], [/./, 7]];
const NETHER = [[/soul/, 3], [/wastes/, 6], [/crimson/, 9], [/warped/, 11], [/basalt/, 14], [/./, 6]];
// Match specific variants before the broad families. Only dry cells vote for a land colour.
const covers = [
  [/cherry/, 'cherry'], [/mushroom/, 'mushroom'], [/badlands/, 'mesa'], [/jungle/, 'jungle'],
  [/ice_spikes|frozen/, 'ice'], [/snowy|:grove$|jagged_peaks/, 'snow'], [/desert|beach/, 'sand'],
  [/stony|gravelly|windswept_hills|pale_garden/, 'stone'], [/taiga/, 'taiga'], [/swamp/, 'swamp'],
  [/savanna/, 'savanna'], [/river/, 'river'], [/forest/, 'forest'],
];
const inferno = [[/crimson/, 'crimson'], [/warped/, 'warped'], [/soul/, 'soul'], [/basalt/, 'basalt']];
const codes = Object.keys(COLORS);
function cover(world, id) {
  if (world === 'world_the_end') return codes.indexOf(/crystal/.test(id) ? 'crystal' : 'end');
  const nether = world === 'world_nether';
  const match = (nether ? inferno : covers).find(([pattern]) => pattern.test(id));
  return codes.indexOf(match?.[1] ?? (nether ? 'wastes' : 'grass'));
}
const TOP = 14;
const folder = process.argv[2];
if (folder) mkdirSync(folder, { recursive: true });
async function get(path, name) {
  const kept = folder && join(folder, name);
  if (kept && existsSync(kept)) return JSON.parse(readFileSync(kept, 'utf8'));
  const res = await fetch(`${SOURCE}/${path}`, { headers: { 'User-Agent': 'repre-parliament' } });
  if (!res.ok) throw new Error(`${path}: ${res.status}`);
  const text = await res.text();
  if (kept) writeFileSync(kept, text);
  await new Promise((resolve) => { setTimeout(resolve, 400); });
  return JSON.parse(text);
}

/** Everything that cannot be reached from the rim over unknown squares lies inside, whatever it is. */
function rim(known) {
  const out = new Uint8Array(n * n);
  const todo = [];
  const visit = (k) => { if (!known[k] && !out[k]) { out[k] = 1; todo.push(k); } };
  for (let i = 0; i < n; i += 1) for (const k of [i, (n - 1) * n + i, i * n, i * n + n - 1]) visit(k);
  while (todo.length) { const k = todo.pop(); const x = k % n; if (x) visit(k - 1); if (x < n - 1) visit(k + 1); if (k >= n) visit(k - n); if (k < n * n - n) visit(k + n); }
  return out;
}

/** The same without islands and lakes of fewer squares than this. */
function settle(wet, side, least) {
  const seen = new Uint8Array(wet.length);
  for (let start = 0; start < wet.length; start += 1) {
    if (seen[start] || wet[start] === OUTSIDE) continue;
    const sea = wet[start] >= SEA;
    const found = [start];
    let edge = false; // what the end of the world cuts off may be larger than it looks
    seen[start] = 1;
    for (const k of found) {
      const x = k % side;
      for (const next of [x > 0 ? k - 1 : -1, x < side - 1 ? k + 1 : -1, k - side, k + side]) {
        if (next < 0 || next >= wet.length || wet[next] === OUTSIDE) { edge = true; continue; }
        if (!seen[next] && (wet[next] >= SEA) === sea) { seen[next] = 1; found.push(next); }
      }
    }
    if (!edge && found.length < least) for (const k of found) wet[k] = sea ? SEA - 1 : SEA + 1;
  }
}

const { maps } = await get('manifest.json', 'manifest.json');
const out = new URL('../public/terrain/', import.meta.url);
rmSync(out, { recursive: true, force: true });
let total = 0;
const index = {};
for (const [world, { biomes, biomeGridBlocks }] of Object.entries(maps)) {
  if (biomeGridBlocks !== SQUARES[0]) throw new Error(`squares of ${biomeGridBlocks} blocks, not ${SQUARES[0]}`);
  const [land, sea, high, deep, kind] = [0, 0, 0, 0, 0].map(() => new Uint8Array(n * n));
  for (const { id, key } of biomes) {
    if (UNDERGROUND.test(id)) continue;
    const { cells } = await get(`data/${world}/biomes/${key}.json`, `${world}-${id.replace(/\W/g, '_')}.json`);
    const [, v] = (world === 'world_nether' ? NETHER : HIGH).find(([pattern]) => pattern.test(id));
    const code = cover(world, id);
    const wet = /ocean$/.test(id);
    for (const [x, z] of cells) {
      const [i, j] = [x + n / 2, z + n / 2];
      if (i < 0 || j < 0 || i >= n || j >= n) continue;
      const k = j * n + i;
      if (wet) { sea[k] = 1; deep[k] = Math.max(deep[k], v); }
      else if (v > high[k]) { land[k] = 1; high[k] = v; kind[k] = code; }
    }
  }
  const gap = codes.indexOf(world === 'world_nether' ? 'basalt' : 'stone');
  const known = land.map((v, k) => v | sea[k]);
  const beyond = world === 'world_the_end' ? new Uint8Array(n * n) : rim(known); // around the islands of the End is just nothing, which is drawn like a sea
  for (let k = 0; k < n * n; k += 1) if (!known[k] && !beyond[k]) { if (world === 'world_the_end') { sea[k] = 1; deep[k] = 1; } else { land[k] = 1; high[k] = TOP; kind[k] = gap; } }

  let bytes = 0;
  index[world] = {};
  for (const square of SQUARES) {
    const by = square / SQUARES[0];
    const side = n / by;
    const wet = new Uint8Array(side * side);
    const votes = new Uint16Array(codes.length);
    const coverAt = new Uint8Array(side * side);
    const height = new Uint8Array(side * side);
    for (let j = 0; j < side; j += 1) for (let i = 0; i < side; i += 1) {
      votes.fill(0);
      let winner = 0;
      let [w, l, h, d, top, s] = [0, 0, 0, 0, 0, 0];
      for (let b = 0; b < by; b += 1) for (let a = 0; a < by; a += 1) {
        const k = (j * by + b) * n + i * by + a;
        if (beyond[k]) continue;
        w += sea[k] && land[k] ? 0.5 : sea[k]; l += 1;
        if (land[k]) {
          h += high[k]; s += 1; if (high[k] > top) top = high[k];
          votes[kind[k]] += 1;
          if (votes[kind[k]] > votes[winner]) winner = kind[k];
        } else d += deep[k];
      }
      const at = j * side + i;
      if (l * 2 < by * by) { wet[at] = OUTSIDE; continue; }
      coverAt[at] = winner;
      wet[at] = Math.round((w / l) * 2 * SEA); // eighths are enough to place the line between two squares
      // Ridges would sink into the mean of a large square.
      height[at] = wet[at] >= SEA ? Math.round((d / Math.max(1, l - s)) * 2) : Math.round((h / s) * 1.3 + top * 0.7);
    }
    if (by > 1) settle(wet, side, by > 2 ? 9 : 6);
    const across = side / TILE;
    let there = ''; // for every tile whether there is one
    mkdirSync(new URL(`${world}/${square}/`, out), { recursive: true });
    for (let b = 0; b < across; b += 1) for (let a = 0; a < across; a += 1) {
      const tile = new Uint8Array(3 * TILE * TILE);
      let some = false;
      for (let j = 0; j < TILE; j += 1) for (let i = 0; i < TILE; i += 1) {
        const k = (b * TILE + j) * side + a * TILE + i;
        const to = j * TILE + i;
        tile[to] = wet[k];
        tile[TILE * TILE + to] = height[k];
        tile[2 * TILE * TILE + to] = wet[k] < SEA ? coverAt[k] || gap : 0;
        if (world === 'world_the_end' ? wet[k] < 2 * SEA : wet[k] !== OUTSIDE) some = true;
      }
      there += some ? 1 : 0;
      if (!some) continue;
      const packed = gzipSync(tile, { level: 9 });
      bytes += packed.length;
      writeFileSync(new URL(`${world}/${square}/${a}-${b}.gz`, out), packed);
    }
    index[world][square] = there;
    console.log(world, square, side, 'squares wide,', there.replaceAll('0', '').length, 'tiles,', Math.round(bytes / 1024), 'KB so far');
  }
  total += bytes;
}
writeFileSync(new URL('../public/terrain-tiles.js', import.meta.url), `// Made by dev/terrain.mjs: which tiles there are, row by row.\nexport default ${JSON.stringify(index, null, 2)};\n`);
console.log(Math.round(total / 1024), 'KB in all');
