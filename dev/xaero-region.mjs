// Reads what Xaero's World Map (save format 7) has kept of 512×512 blocks: for every column its highest block, the
// height of it, the biome, and what can be seen through above it, such as water and glass.
import { inflateRawSync } from 'node:zlib';

/** The files in a zip or jar, each with a function that unpacks it. */
export function unzip(b) {
  let end = b.length - 22;
  while (b.readUInt32LE(end) !== 0x06054b50) end -= 1;
  const files = new Map();
  for (let at = b.readUInt32LE(end + 16), left = b.readUInt16LE(end + 10); left; left -= 1) {
    const [method, size, name, extra, note, start] = [b.readUInt16LE(at + 10), b.readUInt32LE(at + 20), b.readUInt16LE(at + 28), b.readUInt16LE(at + 30), b.readUInt16LE(at + 32), b.readUInt32LE(at + 42)];
    files.set(b.toString('utf8', at + 46, at + 46 + name), () => {
      const from = start + 30 + b.readUInt16LE(start + 26) + b.readUInt16LE(start + 28);
      const packed = b.subarray(from, from + size);
      return method ? inflateRawSync(packed) : packed;
    });
    at += 46 + name + extra + note;
  }
  return files;
}

const GRASS = { Name: 'minecraft:grass_block' };
const WATER = { Name: 'minecraft:water' };
/** Calls `each(x, z, { state, height, biome, over })` for every column that is known, x and z from 0 to 511. */
export function readRegion(zip, each) {
  const [open] = unzip(zip).values();
  const b = open();
  let p = 0;
  const byte = () => b[p++];
  const int = () => { p += 4; return b.readInt32BE(p - 4); };
  const text = () => { const n = b.readUInt16BE(p); p += 2 + n; return b.toString('utf8', p - n, p); };
  const value = (type) => {
    if (type === 1) return byte();
    if (type === 3) return int();
    if (type === 8) return text();
    if (type !== 10) throw new Error(`Unexpected NBT type ${type} at byte ${p}`);
    const all = {};
    for (let next = byte(); next; next = byte()) { const key = text(); all[key] = value(next); }
    return all;
  };
  const block = () => { const type = byte(); text(); return value(type); };
  if (byte() !== 255) throw new Error('This map was saved by a version that is too old');
  const version = int();
  if (version >> 16 !== 7) throw new Error(`Save format ${version >> 16}.${version & 65535}, not 7`);

  const [states, biomes] = [[], []];
  // The first time a thing is met it is written out, after that only its number.
  const known = (list, first, read) => { if (!first) return list[int()]; list.push(read()); return list.at(-1); };
  while (p < b.length) {
    const chunk = byte();
    for (let i = 0; i < 16; i += 1) {
      if (b.readInt32BE(p) === -1) { p += 4; continue; } // never been there
      const [left, top] = [((chunk >> 4) * 4 + (i >> 2)) * 16, ((chunk & 15) * 4 + (i & 3)) * 16];
      for (let x = 0; x < 16; x += 1) for (let z = 0; z < 16; z += 1) {
        const bits = int();
        const state = bits & 1 ? known(states, bits & 0x200000, block) : GRASS;
        const height = ((bits >> 12 & 255) | (bits >> 25 & 15) << 8) << 20 >> 20;
        if (bits & 0x1000000) byte(); // how high the topmost thing is, seen through or not
        const over = [];
        if (bits & 2) for (let left = byte(); left; left -= 1) {
          const more = int();
          over.push({ state: more & 1 ? known(states, more & 1024, block) : WATER, deep: more >> 11 & 15 });
        }
        const biome = bits & 0x100000 ? known(biomes, bits & 0x400000, () => (bits & 0x800000 ? int() : text())) : null;
        each(left + x, top + z, { state, height, biome, over });
      }
      p += 6; // how it was looked at: from above, or in a cave
    }
  }
}
