import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { deflateRawSync, gunzipSync } from 'node:zlib';
import { decode } from '../dev/block-colors.mjs';
import { createFakeBlog } from '../dev/fake-blog.js';
import { readRegion } from '../dev/xaero-region.mjs';
import { clip, lengthOf } from '../public/chart.js';
import { ITEMS, guess, itemOf, pictureOf } from '../public/items.js';
import { mapUrl, readPlace, way } from '../public/place.js';
import { LEVELS, SURVEYS, TILE as TILE_OF_SURVEY } from '../public/survey.js';
import { snap } from '../public/terrain.js';
import { COLORS, OUTSIDE, SEA, SIDE, SQUARES, TILE, rounded, roundedField, trace } from '../public/terrain-make.js';
import THERE from '../public/terrain-tiles.js';
import { createApp } from '../server/app.js';
import { parsePlaces } from '../server/feed.js';
import { openStore } from '../server/store.js';

const net = globalThis.fetch;
const listen = async (server, port = 0) => { await new Promise((r) => { server.listen(port, '127.0.0.1', r); }); return server.address().port; };
const stop = async (server) => { server.closeAllConnections(); await new Promise((r) => { server.close(r); }); };
const MARKERS = JSON.stringify([
  { id: 'yuiroad-buildings', markers: [{ type: 'shape', label: '本部', polygon: [[0.4, 1], [9, 1], [9, 9]] }, { type: 'shape', label: '坏的', polygon: [[0, 1]] }] },
  { id: 'yuiroad-landmarks', markers: [{ type: 'poi', label: '本部</script>', x: 5.2, z: 5 }, { type: 'poi', label: '', x: 1, z: 1 }, { type: 'poi', label: '没坐标' }] },
  { id: 'yuiroad-roads', markers: [{ type: 'line', label: '路', points: [[0, 70, 1], [5, 70, 6]] }] },
]);
let app; let blog; let dir; let site; let blogUrl; let editor;
const raw = (method, url, { body, cookie, origin } = {}) => net(url, { method, redirect: 'manual', headers: { ...(cookie && { Cookie: cookie }), ...(origin && { Origin: origin }), ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
const jsonOf = async (res) => ({ status: res.status, body: await res.json() });
const desk = (method, path, body) => raw(method, `${site}/api/console/${path}`, { cookie: editor, body }).then(jsonOf);
const mine = (cookie, method = 'GET', action = '', body = undefined, origin = site) => raw(method, `${site}/api/account${action && `/${action}`}`, { cookie, body, origin }).then(jsonOf);
const open = async () => (await net(`${site}/api/machines`)).json();
const SAND = { world: 'world', x: -20249, y: -14, z: 3911 };
/** Signs in the way a browser does, starting at `from`. */
const signIn = async (name, from = '') => {
  if (!blog.users.has(name)) blog.addUser(name);
  const start = await raw('GET', `${site}/auth/login${from}`);
  const jar = start.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const bridge = await raw('GET', start.headers.get('location'), { cookie: `SESSION=${blog.signIn(name)}` });
  const done = await raw('GET', bridge.headers.get('location'), { cookie: jar });
  return { to: done.headers.get('location'), cookies: done.headers.getSetCookie(), cookie: done.headers.getSetCookie().find((c) => c.startsWith('repre_account=')).split(';')[0] };
};

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'repre-machines-'));
  blog = createFakeBlog({});
  blogUrl = `http://localhost:${await listen(blog.server)}`;
  const probe = createServer();
  const port = await listen(probe);
  await stop(probe);
  site = blog.site = `http://127.0.0.1:${port}`;
  const fetch = async (url, options) => { if (String(url).startsWith(blogUrl)) return net(url, options); if (String(url).includes('/marker-sets')) return new Response(String(url).includes('/world/') ? MARKERS : '[]'); throw new Error('offline'); };
  app = createApp({ dataDir: dir, secureCookie: false, fetch, accounts: { publicUrl: site, haloUrl: blogUrl, blogUrls: [blogUrl] } });
  await listen(app.server, port);
  await app.auth.setPassword('local-test-password');
  editor = (await raw('POST', `${site}/api/console/login`, { body: { password: 'local-test-password' } })).headers.get('set-cookie').split(';')[0];
});
after(async () => { await Promise.all([stop(app.server), stop(blog.server)]); app.store.close(); rmSync(dir, { recursive: true, force: true }); });

test('coordinates are read from whatever people paste', () => {
  for (const [typed, place] of [
    ['/execute in minecraft:the_nether run tp @s -2940.50 258.00 591.30 90.00 -12.50', { world: 'world_nether', x: -2941, y: 258, z: 591 }],
    ['/execute in minecraft:overworld run tp @s 1.00 64.00 2.00 0.00 0.00', { world: 'world', x: 1, y: 64, z: 2 }],
    [mapUrl(SAND), SAND], ['世界：world_the_end | 位置：4312, 98, -1572', { world: 'world_the_end', x: 4312, y: 98, z: -1572 }],
    ['X: -20249 Y: -14 Z: 3911', { x: -20249, y: -14, z: 3911 }], [' -20249，-14，3911 ', { x: -20249, y: -14, z: 3911 }],
    ['12 64', null], ['1 2 3 4', null], ['', null], ['刷沙机', null],
  ]) assert.deepEqual(readPlace(typed), place, typed);
});

test('the way from a teleport is told by compass, distance and height', () => {
  const from = { world: 'world', x: 0, y: 64, z: 0 };
  const to = (x, y, z, world = 'world') => way(from, { world, x, y, z })?.text;
  assert.deepEqual([to(0, 64, -30), to(30, 64, 0), to(0, 64, 30), to(-30, 64, 0), to(30, 76, -30)], ['往北走 30 格', '往东走 30 格', '往南走 30 格', '往西走 30 格', '往东北走 42 格，再往上 12 格']);
  assert.deepEqual([to(2, 65, 1), to(1, 40, 1), to(9, 9, 9, 'world_nether')], ['', '往下 24 格', undefined]);
});

test('every item of the game is there, has a picture, and is found by name, by other words and by id', () => {
  assert.ok(ITEMS.length > 1600);
  assert.equal(new Set(ITEMS.map((i) => i.name)).size, ITEMS.length, 'no name twice');
  const pictures = new Set(readdirSync(new URL('../public/img/items/', import.meta.url)).map((f) => f.replace(/\.png$/, '')));
  assert.deepEqual(ITEMS.filter((i) => !pictures.has(pictureOf(i.id))).map((i) => i.id), []);
  assert.deepEqual([...pictures].filter((id) => !ITEMS.some((i) => pictureOf(i.id) === id)), [], 'no picture that nothing uses');
  assert.ok(ITEMS.every(({ name }) => name && !/\s/.test(name) && [...name].length <= 30));
  const first = (typed) => guess(typed)[0]?.name;
  assert.deepEqual(['铁', '铁锭', '潜影盒', 'tnt', 'iron_ingot', 'gunpowder', 'white concrete', '土豆', ' '].map(first), ['铁锭', '铁锭', '潜影盒', 'TNT', '铁锭', '火药', '混凝土', '马铃薯', undefined]);
  assert.ok(guess('烟花').some((i) => i.name === '火药'));
  assert.ok(guess('混凝土').length > 30, 'all colours of it');
  assert.ok(guess('锻造模板').length > 15 && guess('音乐唱片').length > 15, 'told apart by their kind');
  assert.equal(itemOf('没见过的东西').id, 'barrel');
});

/** Collects what trace() draws: the area of the land, and the shore. */
function survey(rows, { from = [0, 0], cells = rows.length - 1 } = {}) {
  const wet = Float32Array.from(rows.slice(from[1], from[1] + cells + 1).flatMap((row) => row.slice(from[0], from[0] + cells + 1)));
  const pen = () => { const shapes = []; return { shapes, moveTo: (...p) => shapes.push([p]), lineTo: (...p) => shapes.at(-1).push(p), rect: (x, y, w, h) => shapes.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]), closePath() {} }; };
  const pens = { dry: pen(), shore: pen() };
  trace(wet, cells, ...from, pens);
  const near = (v) => Math.round(v * 1e4) / 1e4;
  return {
    dry: near(pens.dry.shapes.reduce((sum, s) => sum + s.reduce((a, [x, y], i) => { const [u, v] = s[(i + 1) % s.length]; return a + (x * v - u * y) / 2; }, 0), 0)),
    shore: near(pens.shore.shapes.reduce((sum, [[x, y], [u, v]]) => sum + Math.hypot(u - x, v - y), 0)),
    lines: pens.shore.shapes,
  };
}
test('the coast runs between sea and land, and not along the end of the world', () => {
  const [L, S, X] = [0, 8, OUTSIDE];
  assert.deepEqual(survey([[L, L, S, S], [L, L, S, S], [L, L, S, S], [L, L, S, S]]), { dry: 4.5, shore: 3, lines: [0, 1, 2].map((y) => [[1.5, y], [1.5, y + 1]]) });
  assert.ok(survey([[L, 6], [L, 6]]).dry > survey([[L, S], [L, S]]).dry, 'the line lies nearer to the more mixed square');
  const island = survey([[S, S, S], [S, L, S], [S, S, S]]);
  assert.deepEqual([island.dry, island.lines.length], [0.5, 4]);
  assert.equal(survey([[L, S], [S, L]]).lines.length, 2, 'two dry corners are two lines');
  for (const rows of [[[L, S], [S, L]], [[S, L], [L, S]]]) for (const [[x, y], [u, v]] of survey(rows).lines) assert.ok(Math.abs(Math.hypot(u - x, v - y) - Math.SQRT1_2) < 1e-6, 'each goes round its own corner');
  assert.deepEqual([survey([[L, L, X], [L, L, X], [L, L, X]]).shore, survey([[L, L, X], [L, L, X], [L, L, X]]).dry], [0, 3]);
  assert.deepEqual(survey([[X, X], [X, X]]), { dry: 0, shore: 0, lines: [] });
});

test('contours cross signed terrain without painting an area or bridging missing samples', () => {
  const segments = [];
  const shore = { moveTo: (...p) => segments.push([p]), lineTo: (...p) => segments.at(-1).push(p) };
  // A value of 9 is a valid height here. It only means OUTSIDE in a sea coverage grid.
  const field = Float32Array.from([-3, 9, NaN, -3, 9, NaN, -3, 9, NaN]);
  for (const [level, x] of [[-1.5, 0.125], [0, 0.25], [6, 0.75]]) {
    segments.length = 0;
    trace(field, 2, 0, 0, { shore }, level);
    assert.deepEqual(segments, [[[x, 0], [x, 1]], [[x, 1], [x, 2]]]);
  }
});

test('the land between the data is the same whether it is worked out place by place or all at once', () => {
  const side = 24;
  const grid = { side, wet: new Uint8Array(side * side), high: Uint8Array.from({ length: side * side }, (_, k) => (k * 7919) % 31) };
  const pick = (k) => grid.high[k];
  const [u0, v0, step, n] = [3.3, 5.8, 0.25, 40];
  const field = roundedField(grid, pick, u0, v0, step, n);
  const block = (u) => (u + 0.5) * SQUARES[0] - SIDE / 2;
  for (const [i, j] of [[0, 0], [39, 0], [7, 31], [39, 39], [20, 13]]) assert.ok(Math.abs(field[j * n + i] - rounded(grid, pick, block(u0 + i * step), block(v0 + j * step), -1)) < 1e-4, `${i} ${j}`);
  grid.wet[8 * side + 8] = OUTSIDE;
  assert.equal(roundedField(grid, pick, u0, v0, step, n), null, 'at the end of the world each place is looked at by itself');
  assert.equal(roundedField(grid, pick, 18, 5, step, n), null, 'as it is beyond the data');
});

test('patches fit together', () => {
  const side = 41;
  const rows = Array.from({ length: side }, (_, j) => Array.from({ length: side }, (__, i) => (Math.sin(i / 5) + Math.cos(j / 4) > 0 ? 8 : 0)));
  const all = [0, 20].flatMap((y) => [0, 20].map((x) => survey(rows, { from: [x, y], cells: 20 })));
  const whole = survey(rows);
  for (const what of ['dry', 'shore']) assert.ok(Math.abs(all.reduce((sum, one) => sum + one[what], 0) - whole[what]) < 0.01, what);
});

test('the land covers the worlds, and what is listed is there', () => {
  const folder = new URL('../public/terrain/', import.meta.url);
  const tile = (world, square, a, b) => gunzipSync(readFileSync(new URL(`${world}/${square}/${a}-${b}.gz`, folder)));
  assert.deepEqual(Object.keys(THERE), ['world', 'world_nether', 'world_the_end']);
  const names = Object.keys(COLORS);
  const found = new Set();
  let bytes = 0;
  const cells = TILE ** 2;
  for (const [world, sizes] of Object.entries(THERE)) for (const square of SQUARES) {
    const across = SIDE / square / TILE;
    const listed = [...sizes[square]].flatMap((there, k) => (there === '1' ? [`${k % across}-${Math.floor(k / across)}.gz`] : []));
    assert.equal(sizes[square].length, across ** 2);
    assert.deepEqual(readdirSync(new URL(`${world}/${square}/`, folder)).sort(), listed.sort(), `${world} ${square}`);
    for (const file of listed) {
      const packed = readFileSync(new URL(`${world}/${square}/${file}`, folder));
      bytes += packed.length;
      const data = gunzipSync(packed);
      assert.equal(data.length, 3 * cells);
      for (let k = 0; k < cells; k += 1) {
        const code = data[2 * cells + k];
        if (data[k] > OUTSIDE || data[cells + k] > 30 || code >= names.length || (code > 0) !== (data[k] < SEA)) {
          assert.fail(`Invalid terrain in ${world}/${square}/${file} at ${k}`);
        }
        if (code && square === 64) found.add(names[code]);
      }
    }
  }
  for (const name of ['grass', 'sand', 'snow', 'mesa', 'cherry', 'mushroom', 'jungle', 'warped', 'crimson', 'basalt', 'end']) assert.ok(found.has(name), name);
  assert.ok(bytes < 9.4 * 1024 ** 2, 'keep the three worlds below twice the original size');
  /** Eighths of sea at a place. */
  const at = (world, square, x, z) => { const [i, j] = [x, z].map((v) => Math.floor((v + SIDE / 2) / square)); return tile(world, square, Math.floor(i / TILE), Math.floor(j / TILE))[(j % TILE) * TILE + (i % TILE)]; };
  for (const square of SQUARES) {
    assert.equal(at('world', square, -101000, 0), OUTSIDE);
    assert.ok([[-20249, 3911], [0, 0], [56022, 56032]].every(([x, z]) => at('world', square, x, z) < OUTSIDE));
  }
  assert.ok(at('world_the_end', 64, 0, 0) < SEA, 'the main island');
  assert.ok(at('world_the_end', 64, 4312, 9000) >= SEA, 'nothing around it');
});

test('a line to a neighbour out of sight ends at the edge of the map', () => {
  const frame = [0, 0, 100, 50];
  assert.deepEqual(clip([10, 10], [90, 40], frame), [[10, 10], [90, 40]], 'all of it in sight');
  assert.deepEqual(clip([50, 25], [250, 25], frame), [[50, 25], [100, 25]]);
  assert.deepEqual(clip([50, 25], [50, -175], frame), [[50, 25], [50, 0]]);
  assert.deepEqual(clip([50, 25], [150, 125], frame), [[50, 25], [75, 50]]);
  assert.equal(clip([-10, -10], [-5, 60], frame), null);
});

test('scales on which pictures fit the screen, and round lengths for the ruler', () => {
  globalThis.devicePixelRatio = 1.5;
  for (const s of [0.0026, 0.0126, 0.05, 0.31, 1.7, 4]) {
    const near = snap(s);
    assert.ok(Math.abs(near / s - 1) < 0.02, `${s} becomes ${near}`);
    assert.equal(snap(near), near, 'and stays there');
    const length = lengthOf(110, s);
    assert.ok(length * s <= 110 && length * s > 110 / 2.6 && /^[125]0*$/.test(String(length)), `${length} blocks at ${s}`);
  }
  delete globalThis.devicePixelRatio;
});

test('of the map only outlines, roads and named landmarks are taken', () => {
  assert.deepEqual(parsePlaces('world', MARKERS), [
    { kind: 'area', world: 'world', name: '本部', points: [[0, 1], [9, 1], [9, 9]] }, { kind: 'landmark', world: 'world', name: '本部</script>', points: [[5, 5]] }, { kind: 'road', world: 'world', name: '路', points: [[0, 1], [5, 6]] },
  ]);
  assert.throws(() => parsePlaces('world', '{"error":1}'));
});

test('an editor registers teleports and machines; every machine can be found', async () => {
  assert.equal((await raw('POST', `${site}/api/console/machines`, { body: { name: 'x' } })).status, 401);
  assert.equal((await desk('POST', 'phomes', { name: 'sand' })).status, 422, 'a teleport has coordinates');
  const { id: phomeId } = (await desk('POST', 'phomes', { name: ' /phome sand_刷沙机 ', place: SAND })).body;
  assert.equal((await open()).phomes[0].name, 'sand_刷沙机', 'the command itself is not part of the name');
  assert.equal((await desk('POST', 'phomes', { name: 'SAND_刷沙机', place: SAND })).status, 422);
  for (const bad of [{ name: '刷沙机' }, { name: ' ', phomeId }, { name: 'x', phomeId: 'nope' }, { name: 'x', place: { world: 'mars', x: 1, y: 2, z: 3 } }, { name: 'x', place: { world: 'world', x: 1, y: 2 } }, { name: 'x', phomeId, status: 'odd' }, { name: 'x', phomeId, items: Array.from({ length: 13 }, (_, i) => `i${i}`) }]) assert.equal((await desk('POST', 'machines', bad)).status, 422, JSON.stringify(bad));
  const { id } = (await desk('POST', 'machines', { name: '刷沙机', phomeId, items: ['沙子', '沙子', ' ', '红沙'] })).body;
  assert.deepEqual((await open()).machines, [{ id, name: '刷沙机', items: ['沙子', '红沙'], phomeId, zoneId: null, place: null, status: 'on', guide: '', builder: '' }]);
  await desk('PATCH', `machines/${id}`, { status: 'repair', place: { ...SAND, x: -20200 } });
  assert.deepEqual([(await open()).machines[0].status, (await open()).machines[0].place.x, (await open()).machines[0].items.length], ['repair', -20200, 2]);
  assert.equal((await desk('PATCH', `machines/${id}`, { phomeId: null, place: null })).status, 422);
  assert.match((await desk('DELETE', `phomes/${phomeId}`)).body.error, /刷沙机/, 'a teleport in use stays');
  const { removed } = (await desk('DELETE', `machines/${id}`)).body;
  assert.equal((await open()).machines.length, 0);
  assert.equal((await desk('POST', 'machines', removed)).body.id, id, 'undone, a link to it still works');
});

test('a zone holds many machines: they share its teleport, and it carries the emblem of a faction', async () => {
  const { phomes: [{ id: phomeId }] } = await open();
  for (const bad of [{ name: '工业区' }, { name: '', phomeId }, { name: '工业区', phomeId: 'nope' }]) assert.equal((await desk('POST', 'zones', bad)).status, 422);
  const { id: zoneId } = (await desk('POST', 'zones', { name: '工业区', phomeId, factionId: 'aki', guide: '从南门进' })).body;
  assert.equal((await desk('POST', 'zones', { name: '工业区', phomeId })).status, 422, 'one of each name');
  const { id } = (await desk('POST', 'machines', { name: '刷铁机', zoneId, phomeId, items: ['铁锭'], place: { ...SAND, z: 3950 } })).body;
  const inside = (await open()).machines.find((m) => m.id === id);
  assert.deepEqual([inside.zoneId, inside.phomeId], [zoneId, null], "the zone's teleport is the one");
  assert.equal((await desk('PATCH', `machines/${id}`, { place: null })).status, 200, 'in a zone it can be found without coordinates of its own');
  assert.equal((await desk('PATCH', `machines/${id}`, { zoneId: null })).status, 422);
  assert.match((await desk('DELETE', `zones/${zoneId}`)).body.error, /1 台机器/);
  assert.match((await desk('DELETE', `phomes/${phomeId}`)).body.error, /工业区/);
  const { id: other } = (await desk('POST', 'zones', { name: '空的', phomeId, factionId: 'no-such' })).body;
  assert.equal((await open()).zones.find((z) => z.id === other).factionId, null);
  await desk('PATCH', `zones/${other}`, { name: '还是空的' });
  const { removed } = (await desk('DELETE', `zones/${other}`)).body;
  assert.equal(removed.name, '还是空的');
  assert.equal((await open()).zones.length, 1);
  const state = JSON.parse((await (await net(`${site}/machines`)).text()).match(/id="state">(.*?)<\/script>/s)[1]);
  assert.deepEqual([state.factions.map((f) => f.id), state.zones[0].guide], [['aki'], '从南门进']);
});

test('a database from before there were zones gets them', () => {
  const old = mkdtempSync(join(tmpdir(), 'repre-old-'));
  const first = openStore(old);
  first.addMachine({ name: '老机器', place: SAND });
  first.db.exec('ALTER TABLE machines DROP COLUMN zone_id; DROP TABLE zones');
  first.close();
  const again = openStore(old);
  try { assert.deepEqual([again.listMachines().zones, again.listMachines().machines[0].zoneId], [[], null]); } finally { again.close(); rmSync(old, { recursive: true, force: true }); }
});

test('they are in exports and daily copies, and a file from before leaves them alone', async () => {
  const { state } = (await desk('GET', 'state')).body;
  assert.deepEqual([state.machines.length, state.phomes.length, state.zones.length], [2, 1, 1]);
  assert.deepEqual((await desk('PUT', 'import', state)).body.state, state);
  const { machines, phomes, zones, ...older } = state;
  assert.deepEqual((await desk('PUT', 'import', older)).body.state, state);
  assert.ok(readdirSync(join(dir, 'backups')).every((f) => Array.isArray(JSON.parse(readFileSync(join(dir, 'backups', f), 'utf8')).machines)));
});

test('the front page has what its map and its list of goods need, and no more', async () => {
  const listed = await open();
  const { works } = JSON.parse((await (await net(site)).text()).match(/id="state">(.*?)<\/script>/s)[1]);
  assert.deepEqual([works.zones, works.phomes], [listed.zones, listed.phomes]);
  assert.deepEqual(works.machines, listed.machines.map(({ guide, builder, ...machine }) => machine));
  assert.ok(works.places.every((p) => p.kind === 'landmark' && p.name && p.points.length === 1), 'of what players marked only the landmarks');
  assert.ok(!('works' in await (await net(`${site}/api/parliament`)).json()));
});

test('the page has everything embedded, may show the map, and does without it', async () => {
  const page = await net(`${site}/machines`);
  const html = await page.text();
  assert.equal(page.status, 200);
  assert.match(html, /<title>机器点位 - /);
  assert.ok(html.includes('sand_刷沙机'));
  assert.match(page.headers.get('content-security-policy'), /frame-src https:\/\/map\.zenoxs\.cn$/);
  assert.doesNotMatch((await net(site)).headers.get('content-security-policy'), /frame-src/);
  assert.doesNotMatch(html.match(/id="state">(.*?)<\/script>/s)[1], /</, 'names from the map cannot end the script');
  await new Promise((r) => { setTimeout(r, 30); });
  const state = JSON.parse((await (await net(`${site}/machines`)).text()).match(/id="state">(.*?)<\/script>/s)[1]);
  assert.equal(state.places.length, 3);
  assert.ok(!('places' in await (await net(`${site}/api/feed`)).json()));
});

test('a visitor sends one in, an editor lets it through or not, and the visitor is told', async () => {
  const away = await signIn('alice', '?from=machines');
  assert.equal(away.to, `${site}/machines#account`, 'back to where the sign-in began');
  assert.ok(away.cookies.some((c) => /^repre_from=; .*Max-Age=0/.test(c)));
  assert.equal((await signIn('alice', '?from=https://evil.example')).to, `${site}/#account`);
  const { cookie } = away;
  const { phomeId } = (await open()).machines[0];
  const good = { name: '刷雪机', phomeId, items: ['雪球'], place: { ...SAND, z: 4000 }, guide: '拉杆', status: 'off' };
  assert.equal((await mine(undefined, 'POST', 'machine', good)).status, 401);
  assert.equal((await mine(cookie, 'POST', 'machine', good, 'https://evil.example')).status, 403);
  assert.equal((await mine(cookie, 'POST', 'machine', { name: '哪都没有' })).status, 422);
  const sent = await mine(cookie, 'POST', 'machine', good);
  assert.deepEqual([sent.status, sent.body.machines.map((r) => [r.name, r.status])], [200, [['刷雪机', 'pending']]]);
  assert.ok((await open()).machines.every((m) => m.name !== '刷雪机'), 'not public yet');
  assert.doesNotMatch(await (await net(`${site}/machines`)).text(), /刷雪机/);

  const [asked] = (await desk('GET', 'state')).body.requests;
  assert.deepEqual([asked.username, asked.machine.name, asked.machine.status], ['alice', '刷雪机', 'on']);
  const bob = (await signIn('bob')).cookie;
  assert.equal((await mine(bob, 'DELETE', 'machine', { id: asked.id })).status, 422, "not somebody else's to take back");
  assert.deepEqual((await mine(bob)).body.machines, []);
  assert.equal((await desk('PATCH', `requests/${asked.id}`, { action: 'approve', machine: { name: '' } })).status, 422);
  const ok = await desk('PATCH', `requests/${asked.id}`, { action: 'approve', machine: { ...asked.machine, name: '刷雪机一号' } });
  assert.deepEqual([ok.status, ok.body.requests.length, ok.body.state.machines.at(-1).name], [200, 0, '刷雪机一号'], "the editor's version counts");
  const told = (await mine(cookie)).body.machines[0];
  assert.deepEqual([told.status, told.machineId], ['approved', (await open()).machines.at(-1).id]);
  assert.equal((await desk('PATCH', `requests/${asked.id}`, { action: 'approve', machine: good })).status, 422, 'only once');
  assert.doesNotMatch(JSON.stringify(await open()), /alice/);

  await mine(cookie, 'POST', 'machine', { ...good, name: '重复的' });
  const again = (await desk('GET', 'state')).body.requests[0];
  assert.equal((await desk('PATCH', `requests/${again.id}`, { action: 'odd' })).status, 422);
  await desk('PATCH', `requests/${again.id}`, { action: 'reject', reason: '已经有了' });
  assert.deepEqual([(await mine(cookie)).body.machines[0].status, (await mine(cookie)).body.machines[0].reason], ['rejected', '已经有了']);
  const third = (await mine(cookie, 'POST', 'machine', { ...good, name: '算了' })).body.machines[0];
  assert.equal((await mine(cookie, 'DELETE', 'machine', { id: third.id })).body.machines.length, 2);
  for (let i = 0; i < 27; i += 1) assert.equal((await mine(cookie, 'POST', 'machine', { ...good, name: `n${i}` })).status, 200);
  assert.match((await mine(cookie, 'POST', 'machine', good)).body.error, /一天最多/);
});

test('every surveyed place is there in tiles of every level, whole in the middle and dissolving at the rim', () => {
  for (const { name, world, x, z, w, h } of SURVEYS) {
    assert.ok(world in THERE && Math.abs(x) < SIDE / 2 && Math.abs(z) < SIDE / 2, `${name} lies in the world`);
    for (const by of LEVELS) {
      const folder = new URL(`../public/survey/${name}/${by}/`, import.meta.url);
      const [wide, high] = [Math.ceil(w / by), Math.ceil(h / by)];
      const tiles = [];
      for (let b = 0; b * TILE_OF_SURVEY < high; b += 1) for (let a = 0; a * TILE_OF_SURVEY < wide; a += 1) tiles.push([a, b]);
      assert.deepEqual(readdirSync(folder).sort(), tiles.map((t) => `${t.join('-')}.png`).sort());
      let seen = 0;
      for (const [a, b] of tiles) {
        const picture = decode(readFileSync(new URL(`${a}-${b}.png`, folder)));
        assert.deepEqual([picture.w, picture.h], [Math.min(TILE_OF_SURVEY, wide - a * TILE_OF_SURVEY), Math.min(TILE_OF_SURVEY, high - b * TILE_OF_SURVEY)]);
        for (let i = 3; i < picture.data.length; i += 4) if (picture.data[i]) seen += 1;
        if (!a && !b) assert.ok(picture.data[3] < 40, 'nothing hard at the corner');
      }
      assert.ok(seen > wide * high * 0.7, `${name}/${by} is mostly known`);
    }
  }
});

test('a region of the map of Xaero is read block by block, with what one sees through and the biome', () => {
  const int = (v) => { const b = Buffer.alloc(4); b.writeInt32BE(v); return b; };
  const text = (v) => { const b = Buffer.alloc(2); b.writeUInt16BE(Buffer.byteLength(v)); return Buffer.concat([b, Buffer.from(v)]); };
  const block = (name) => Buffer.concat([Buffer.from([10, 0, 0, 8]), text('Name'), text(name), Buffer.from([0])]);
  const height = (y) => (y & 255) << 12 | (y >> 8 & 15) << 25;
  const parts = [Buffer.from([255]), int(7 << 16 | 8), Buffer.from([2 << 4 | 1])]; // one chunk of 64 blocks, in it one of 16
  // The first column brings a new block, water over it and a new biome; the second takes up the same; the rest is grass.
  parts.push(int(1 | 0x200000 | 2 | 0x100000 | 0x400000 | height(-12)), block('minecraft:sand'), Buffer.from([1]), int(3 << 11), text('minecraft:ocean'));
  parts.push(int(1 | 0x100000 | height(300)), int(0), int(0));
  for (let i = 2; i < 256; i += 1) parts.push(int(height(64)));
  parts.push(Buffer.alloc(6), ...Array.from({ length: 15 }, () => int(-1)));
  const packed = deflateRawSync(Buffer.concat(parts));
  const name = Buffer.from('region.xaero');
  const [local, central, end] = [Buffer.alloc(30), Buffer.alloc(46), Buffer.alloc(22)];
  local.writeUInt16LE(name.length, 26);
  central.writeUInt16LE(8, 10); central.writeUInt32LE(packed.length, 20); central.writeUInt16LE(name.length, 28);
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(1, 10); end.writeUInt32LE(30 + name.length + packed.length, 16);
  const columns = new Map();
  readRegion(Buffer.concat([local, name, packed, central, name, end]), (x, z, column) => { columns.set(`${x} ${z}`, column); });
  assert.equal(columns.size, 256);
  assert.deepEqual(columns.get('128 64'), { state: { Name: 'minecraft:sand' }, height: -12, biome: 'minecraft:ocean', over: [{ state: { Name: 'minecraft:water' }, deep: 3 }] });
  assert.deepEqual(columns.get('128 65'), { state: { Name: 'minecraft:sand' }, height: 300, biome: 'minecraft:ocean', over: [] });
  assert.deepEqual(columns.get('143 79'), { state: { Name: 'minecraft:grass_block' }, height: 64, biome: null, over: [] });
});

test('the page of the machines has every part its script asks for', () => {
  const [page, script] = ['machines.html', 'machines.js'].map((name) => readFileSync(new URL(`../public/${name}`, import.meta.url), 'utf8'));
  const asked = [...script.matchAll(/\$\('([\w-]+)'\)/g)].map(([, id]) => id);
  assert.ok(asked.length > 20);
  for (const id of new Set(asked)) assert.ok(page.includes(`id="${id}"`), id);
});
