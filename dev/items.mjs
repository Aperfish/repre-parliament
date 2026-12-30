// Makes public/item-names.js: every item of the game with its Chinese name, as Mojang ships them. Run it when the server
// moves to a newer version, with that version:
//   node dev/items.mjs 26.3
// The pictures in public/img/items/ are named after the ids. For new items it fetches the inventory pictures of the
// Minecraft Wiki, one after another, and tells which it did not find: those are to be added by hand as 32x32 PNGs.
import { existsSync, writeFileSync } from 'node:fs';
import { inflateRawSync } from 'node:zlib';

const headers = { 'User-Agent': 'repre-parliament' };
const get = async (url, more = {}) => { const res = await fetch(url, { headers: { ...headers, ...more } }); if (!res.ok) throw new Error(`${res.status} ${url}`); return res; };
const json = async (url) => (await get(url)).json();
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

const { versions } = await json('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
const version = versions.find((v) => v.id === process.argv[2]);
if (!version) throw new Error('usage: node dev/items.mjs <version>');
const { assetIndex, downloads: { client } } = await json(version.url);

/* The list of items is the list of a folder in the game's jar. Only the end of that file is fetched, where its contents are listed. */
const part = async (from, to) => Buffer.from(await (await get(client.url, { Range: `bytes=${from}-${to}` })).arrayBuffer());
const tail = await part(client.size - 65_600, client.size - 1);
const end = tail.lastIndexOf(Buffer.from('PK\x05\x06', 'latin1'));
const [length, offset] = [tail.readUInt32LE(end + 12), tail.readUInt32LE(end + 16)];
const directory = await part(offset, offset + length - 1);
const files = new Map();
for (let p = 0; p < directory.length;) {
  const [name, extra, comment] = [28, 30, 32].map((at) => directory.readUInt16LE(p + at));
  files.set(directory.toString('utf8', p + 46, p + 46 + name), { packed: directory.readUInt32LE(p + 20), at: directory.readUInt32LE(p + 42) });
  p += 46 + name + extra + comment;
}
const ids = [...files.keys()].map((f) => f.match(/^assets\/minecraft\/items\/(\w+)\.json$/)?.[1]).filter((id) => id && id !== 'air').sort();

const english = files.get('assets/minecraft/lang/en_us.json');
const raw = await part(english.at, english.at + english.packed + 400);
const start = 30 + raw.readUInt16LE(26) + raw.readUInt16LE(28);
const en = JSON.parse(inflateRawSync(raw.subarray(start, start + english.packed)));
const { hash } = (await json(assetIndex.url)).objects['minecraft/lang/zh_cn.json'];
const zh = await json(`https://resources.download.minecraft.net/${hash.slice(0, 2)}/${hash}`);

const nameIn = (lang, id) => lang[`item.minecraft.${id}`] ?? lang[`block.minecraft.${id}`];
/** Some share one name in the game and are told apart by a second line. */
function name(id) {
  const [, trim] = id.match(/^(\w+)_armor_trim_smithing_template$/) ?? [];
  if (trim) return `${zh[`trim_pattern.minecraft.${trim}`]}锻造模板`;
  if (id === 'netherite_upgrade_smithing_template') return `${zh['upgrade.minecraft.netherite_upgrade']}锻造模板`;
  if (id.startsWith('music_disc_')) return `${nameIn(zh, id)}（${id.slice(11).replaceAll('_', ' ')}）`;
  if (zh[`item.minecraft.${id}.desc`] && id.endsWith('_banner_pattern')) return zh[`item.minecraft.${id}.desc`] + nameIn(zh, id);
  return nameIn(zh, id);
}
const lines = ids.map((id) => `${id} ${name(id).replaceAll(' ', '')}`);
const doubled = Map.groupBy(ids, name).entries().filter(([, same]) => same.length > 1).toArray();
if (doubled.length) throw new Error(`the same name twice: ${JSON.stringify(doubled)}`);
writeFileSync(new URL('../public/item-names.js', import.meta.url), `// Every item of Minecraft ${version.id} and its Chinese name. Made by dev/items.mjs from the game's own files.\nexport default \`\n${lines.join('\n')}\`;\n`);
console.log(ids.length, 'items');

const { pictureOf } = await import('../public/items.js');
const missing = [];
for (const id of new Set(ids.map(pictureOf))) {
  const picture = new URL(`../public/img/items/${id}.png`, import.meta.url);
  if (existsSync(picture)) continue;
  const res = await fetch(`https://minecraft.wiki/images/Invicon_${encodeURIComponent(nameIn(en, id).replaceAll(' ', '_'))}.png`, { headers });
  if (res.status === 403 || res.status === 429) throw new Error('the wiki asks to stop');
  if (res.ok) writeFileSync(picture, Buffer.from(await res.arrayBuffer())); else missing.push(id);
  await pause(300);
}
console.log('without a picture:', missing.join(' ') || 'none');
