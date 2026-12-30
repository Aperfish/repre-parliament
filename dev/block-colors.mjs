// The mean colour of every block seen from above, out of the pictures in the game itself.
import { inflateSync } from 'node:zlib';

/** An 8-bit RGBA picture out of a PNG of any kind the game uses. */
export function decode(png) {
  const [w, h, depth, type] = [png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]];
  const parts = [];
  let [palette, clear] = [null, null];
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    const kind = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + size);
    if (kind === 'IDAT') parts.push(body); else if (kind === 'PLTE') palette = body; else if (kind === 'tRNS') clear = body;
    at += 12 + size;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[type];
  const [step, row] = [Math.max(1, channels * depth >> 3), Math.ceil(w * channels * depth / 8)];
  const out = new Uint8Array(w * h * 4);
  let above = new Uint8Array(row);
  for (let y = 0; y < h; y += 1) {
    const filter = raw[y * (row + 1)];
    const line = Uint8Array.from(raw.subarray(y * (row + 1) + 1, (y + 1) * (row + 1)));
    for (let i = 0; i < row; i += 1) {
      const [a, b, c] = [i < step ? 0 : line[i - step], above[i], i < step ? 0 : above[i - step]];
      const [pa, pb, pc] = [Math.abs(b - c), Math.abs(a - c), Math.abs(a + b - 2 * c)];
      line[i] += [0, a, b, a + b >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][filter];
    }
    for (let x = 0; x < w; x += 1) {
      const at = (k) => (depth === 16 ? line[(x * channels + k) * 2] : depth === 8 ? line[x * channels + k] : line[x * depth >> 3] >> 8 - depth - (x * depth & 7) & (1 << depth) - 1);
      const grey = depth < 8 ? 255 / ((1 << depth) - 1) : 1;
      const v = at(0);
      out.set(type === 3 ? [...palette.subarray(v * 3, v * 3 + 3), clear?.[v] ?? 255]
        : type > 3 ? (type === 4 ? [v, v, v, at(1)] : [v, at(1), at(2), at(3)])
        : type === 2 ? [v, at(1), at(2), 255] : [v * grey, v * grey, v * grey, clear && clear.readUInt16BE(0) === v ? 0 : 255], (y * w + x) * 4);
    }
    above = line;
  }
  return { w, h, data: out };
}

const hex = (v) => (typeof v === 'number' ? [v >> 16 & 255, v >> 8 & 255, v & 255] : [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)));
const short = (name) => name.replace(/^minecraft:/, '');
// The colour of these comes from the program of the game, not from its pictures.
const FIXED = { birch_leaves: '#80a755', spruce_leaves: '#619961', lily_pad: '#208030' };
const FOLIAGE = /leaves$|^vine$|bush$/;

/** Gives a function from a block and a biome to { rgb, cover }: its colour, and how much of the square it hides. */
export function createColors(jar) {
  const json = (path) => { const open = jar.get(path); return open ? JSON.parse(open()) : null; };
  const picture = (path) => { const open = jar.get(`assets/minecraft/textures/${path}.png`); return open ? decode(open()) : null; };
  const maps = { grass: picture('colormap/grass'), foliage: picture('colormap/foliage') };
  const kept = new Map();
  const once = (key, make) => { if (!kept.has(key)) kept.set(key, make()); return kept.get(key); };

  /** With everything it takes over from the models it is made of. */
  function model(name) {
    const one = json(`assets/minecraft/models/${short(name)}.json`) ?? {};
    const base = one.parent ? model(one.parent) : {};
    return { textures: { ...base.textures, ...one.textures }, elements: one.elements ?? base.elements };
  }
  function variant({ Name, Properties = {} }) {
    const all = json(`assets/minecraft/blockstates/${short(Name)}.json`);
    if (!all) return null;
    const fits = (when) => when.split(',').every((part) => { const [k, v] = part.split('='); return !k || String(Properties[k]) === v; });
    const one = all.variants ? all.variants[Object.keys(all.variants).find(fits)] ?? Object.values(all.variants)[0] : all.multipart[0].apply;
    return Array.isArray(one) ? one[0] : one;
  }
  const mean = (path) => once(`picture ${path}`, () => {
    const image = picture(short(path));
    if (!image) return null;
    const size = Math.min(image.w, image.h); // the first picture of those that move
    const sum = [0, 0, 0, 0];
    for (let i = 0; i < size * size; i += 1) {
      const at = (Math.floor(i / size) * image.w + i % size) * 4;
      const a = image.data[at + 3];
      for (let k = 0; k < 3; k += 1) sum[k] += image.data[at + k] ** 2 * a;
      sum[3] += a;
    }
    return sum[3] ? { rgb: sum.slice(0, 3).map((v) => Math.sqrt(v / sum[3])), cover: sum[3] / 255 / size / size } : null;
  });
  const look = (state) => once(`block ${JSON.stringify(state)}`, () => {
    const chosen = variant(state);
    if (!chosen) return null;
    const { textures = {}, elements = [] } = model(chosen.model);
    const resolve = (name) => { let v = name; while (v?.startsWith?.('#')) v = textures[v.slice(1)]; return typeof v === 'object' ? v?.sprite : v; };
    const face = { 90: 'south', 180: 'down', 270: 'north' }[chosen.x] ?? 'up'; // what is turned to the sky
    const top = elements.filter((e) => e.faces[face]).sort((a, b) => b.to[1] - a.to[1])[0]?.faces[face];
    const path = resolve(top?.texture) ?? resolve('#particle') ?? resolve(Object.keys(textures).map((k) => `#${k}`)[0]);
    return path ? { ...mean(path), tinted: top ? top.tintindex !== undefined : /fern|grass|vine/.test(state.Name) } : null;
  });
  const climate = (biome) => once(`biome ${biome}`, () => json(`data/minecraft/worldgen/biome/${short(biome ?? 'plains')}.json`) ?? json('data/minecraft/worldgen/biome/plains.json'));
  function tint(name, biome) {
    if (FIXED[name]) return hex(FIXED[name]);
    if (name === 'redstone_wire') return [160, 20, 10];
    const { temperature, downfall, effects } = climate(biome);
    if (name.includes('water')) return hex(effects.water_color);
    const kind = FOLIAGE.test(name) ? 'foliage' : 'grass';
    if (effects[`${kind}_color`]) return hex(effects[`${kind}_color`]);
    const warm = Math.min(1, Math.max(0, temperature));
    const wet = Math.min(1, Math.max(0, downfall)) * warm;
    const at = (Math.floor((1 - wet) * 255) * 256 + Math.floor((1 - warm) * 255)) * 4;
    return [...maps[kind].data.subarray(at, at + 3)];
  }

  return (state, biome) => once(`${JSON.stringify(state)} ${biome}`, () => {
    const name = short(state.Name);
    if (name === 'water') return { rgb: mean('block/water_still').rgb.map((v, k) => v * tint(name, biome)[k] / 255), cover: 1 };
    if (name === 'lava') return { rgb: mean('block/lava_still').rgb, cover: 1 };
    const seen = look(state);
    if (!seen?.rgb) return null;
    return seen.tinted ? { rgb: seen.rgb.map((v, k) => v * tint(name, biome)[k] / 255), cover: seen.cover } : seen;
  });
}
