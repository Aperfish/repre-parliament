import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { createNameTracker, DAY, isDue, lookupName } from '../server/names.js';
import { openStore } from '../server/store.js';

const HOUR = DAY / 24;
const id = (n) => String(n).padStart(32, '0');
/** A data directory, removed after the test once `close` has let go of the database. */
const tempDir = (t, close) => {
  const dir = mkdtempSync(join(tmpdir(), 'repre-names-'));
  t.after(async () => { await close(); rmSync(dir, { recursive: true, force: true }); });
  return dir;
};

/** A house whose members are [name, uuid number or null], and a pretend Mojang: number -> name or a function. */
function setup(t, people, mojang) {
  const store = openStore(tempDir(t, () => store.close()));
  const { settings } = store.state();
  store.importAll({ settings, factions: [{ id: 'f', name: 'F', color: '#112233', members: people.map(([name, n], i) => ({ id: `m${i}`, name, uuid: n && id(n) })) }] });
  const asked = [];
  const clock = { now: Date.UTC(2026, 0, 1) };
  const fetch = async (url) => {
    const uuid = String(url).split('/').at(-1);
    const n = Number(uuid);
    asked.push(n);
    const answer = typeof mojang[n] === 'function' ? await mojang[n](String(url)) : mojang[n];
    if (answer instanceof Response) return answer;
    return answer ? Response.json({ id: uuid, name: answer }) : new Response(null, { status: 404 });
  };
  const tracker = createNameTracker(store, { fetch, now: () => clock.now, gap: 0, timeout: 50 });
  return {
    store, tracker, asked, clock, mojang,
    names: () => store.state().factions[0].members.map((m) => m.name),
    former: () => Object.fromEntries(store.state().factions[0].members.filter((m) => m.formerNames).map((m) => [m.name, m.formerNames])),
    report: () => store.getNameReport(),
  };
}
const limited = (after) => () => new Response('', { status: 429, headers: after ? { 'Retry-After': String(after) } : {} });

test('a renamed player is updated and the old name kept, newest first', async (t) => {
  const s = setup(t, [['Old', 1], ['Same', 2], ['NoAccount', null]], { 1: 'New', 2: 'Same' });
  await s.tracker.check();
  assert.deepEqual(s.names(), ['New', 'Same', 'NoAccount']);
  assert.deepEqual(s.former(), { New: ['Old'] });
  assert.deepEqual(s.asked, [1, 2]);
  assert.deepEqual(s.report().renames.map(({ from, to }) => [from, to]), [['Old', 'New']]);
  assert.deepEqual([s.report().total, s.report().pending, s.report().failed], [2, [], []]);

  s.mojang[1] = 'Newer';
  await s.tracker.check();
  assert.deepEqual(s.former(), { Newer: ['New', 'Old'] });
  s.mojang[1] = 'Old';
  await s.tracker.check();
  assert.deepEqual(s.former(), { Old: ['Newer', 'New'] }, 'the name in use is not listed as a former one');
  s.mojang[1] = 'Last';
  await s.tracker.check();
  assert.deepEqual(s.former(), { Last: ['Old', 'Newer', 'New'] });
});

test('a change of case is applied without a former name', async (t) => {
  const s = setup(t, [['steve', 1]], { 1: 'Steve' });
  await s.tracker.check();
  assert.deepEqual(s.names(), ['Steve']);
  assert.deepEqual(s.former(), {});
});

test('nothing changes when nobody was renamed', async (t) => {
  const s = setup(t, [['Same', 1]], { 1: 'Same' });
  const before = s.store.updatedAt();
  await new Promise((resolve) => { setTimeout(resolve, 5); });
  await s.tracker.check();
  assert.equal(s.store.updatedAt(), before);
});

test('players who swapped or passed on names are renamed together', async (t) => {
  const s = setup(t, [['A', 1], ['B', 2], ['C', 3], ['D', 4]], { 1: 'B', 2: 'A', 3: 'D', 4: 'E' });
  await s.tracker.check();
  assert.deepEqual(s.names(), ['B', 'A', 'D', 'E']);
  assert.deepEqual(s.former(), { B: ['A'], A: ['B'], D: ['C'], E: ['D'] });
  assert.deepEqual(s.report().conflicts, []);
});

test('a new name held by someone who keeps it is reported and leaves both alone', async (t) => {
  const s = setup(t, [['Old', 1], ['taken', null], ['Waits', 3]], { 1: 'Taken', 3: 'Old' });
  await s.tracker.check();
  assert.deepEqual(s.names(), ['Old', 'taken', 'Waits']);
  assert.deepEqual(s.former(), {});
  assert.deepEqual(s.report().conflicts.map(({ from, to, holderId }) => [from, to, holderId]).sort(), [['Old', 'Taken', 'm1'], ['Waits', 'Old', 'm0']]);
  assert.equal(s.report().retryAt, null);
});

test('two seats with the same account: the second is reported, not merged', async (t) => {
  const s = setup(t, [['Old', 1], ['Older', 1]], { 1: 'New' });
  await s.tracker.check();
  assert.deepEqual(s.names(), ['New', 'Older']);
  assert.deepEqual(s.asked, [1]);
  assert.equal(s.report().conflicts[0].holderId, 'm0');
});

test('when limited, the check stops, keeps what it has and goes on later', async (t) => {
  const s = setup(t, [['A', 1], ['B', 2], ['C', 3]], { 1: 'A2', 2: limited(1800), 3: 'C2' });
  await s.tracker.check();
  assert.deepEqual(s.names(), ['A2', 'B', 'C']);
  assert.deepEqual(s.asked, [1, 2], 'no further request, and no second address, after a 429');
  assert.equal(s.report().reason, 'limited');
  assert.equal(s.report().retryAt, s.clock.now + HOUR / 2);

  s.mojang[2] = 'B2';
  s.clock.now += HOUR / 2 - 1;
  assert.equal(s.tracker.tick(), null, 'not before the time Mojang asked for');
  s.clock.now += 1;
  await s.tracker.tick();
  assert.deepEqual(s.asked, [1, 2, 2, 3], 'only the open ones are asked again');
  assert.deepEqual(s.names(), ['A2', 'B2', 'C2']);
  assert.deepEqual([s.report().pending, s.report().retryAt, s.report().renames.length], [[], null, 3]);
});

test('a swap split by a limit is finished by the next pass', async (t) => {
  const s = setup(t, [['A', 1], ['B', 2]], { 1: 'B', 2: limited() });
  await s.tracker.check();
  assert.deepEqual(s.names(), ['A', 'B']);
  assert.deepEqual(s.report().conflicts, []);
  assert.deepEqual(s.report().pending.sort(), [id(1), id(2)]);
  s.mojang[2] = 'A';
  s.clock.now = s.report().retryAt;
  await s.tracker.tick();
  assert.deepEqual(s.names(), ['B', 'A']);
});

test('unreachable: gives up after three in a row, retries ever later, then waits for the next day', async (t) => {
  const down = () => { throw new TypeError('fetch failed'); };
  const s = setup(t, [['A', 1], ['B', 2], ['C', 3], ['D', 4]], { 1: down, 2: down, 3: down, 4: 'D2' });
  await s.tracker.check();
  assert.deepEqual([...new Set(s.asked)], [1, 2, 3]);
  assert.equal(s.report().reason, 'offline');
  const waits = [];
  while (s.report().retryAt) {
    waits.push((s.report().retryAt - s.clock.now) / 60_000);
    s.clock.now = s.report().retryAt;
    await s.tracker.tick();
  }
  assert.deepEqual(waits, [10, 20, 40, 60, 60]);
  assert.deepEqual(s.names(), ['A', 'B', 'C', 'D']);
  assert.equal(s.report().failed.length, 4);
  assert.equal(isDue(s.report(), s.clock.now + DAY - 1), false);
  assert.equal(isDue(s.report(), s.clock.now + DAY), true);
});

test('empty, malformed and foreign answers never change a name', async (t) => {
  const bad = {
    1: () => new Response(null, { status: 204 }),
    2: () => new Response('<html>busy</html>'),
    3: () => Response.json({ id: id(3) }),
    4: 'ok_but',
    5: () => Response.json({ id: id(5), name: 'no spaces allowed' }),
    6: 'still_ok',
    7: () => Response.json({ id: id(99), name: 'SomeoneElse' }),
    8: () => Response.json(null),
    9: 'fine',
    10: () => new Response('', { status: 500 }),
    11: () => new Promise((resolve) => { setTimeout(resolve, 500, new Response('')).unref(); }),
  };
  const s = setup(t, Object.keys(bad).map((n) => [`P${n}`, Number(n)]), bad);
  await s.tracker.check();
  assert.deepEqual(s.names(), ['P1', 'P2', 'P3', 'ok_but', 'P5', 'still_ok', 'P7', 'P8', 'fine', 'P10', 'P11']);
  assert.deepEqual(s.report().missing, [id(1)]);
  assert.deepEqual(s.report().failed, [2, 3, 5, 7, 8, 10, 11].map(id));
});

test('one address failing is made up for by the other, and a hanging one times out', async () => {
  const urls = [];
  const fetch = async (url, { signal }) => {
    urls.push(new URL(url).host);
    if (urls.length === 1) return new Promise((resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); });
    return Response.json({ id: id(1).replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-'), name: 'Steve' });
  };
  const alive = setTimeout(() => {}, 5000); // AbortSignal.timeout alone does not keep the process running
  assert.deepEqual(await lookupName(id(1), { fetch, timeout: 20 }), { status: 'ok', name: 'Steve' });
  clearTimeout(alive);
  assert.deepEqual(urls, ['api.minecraftservices.com', 'sessionserver.mojang.com']);
});

test('an account is only called missing when both addresses say so', async () => {
  const gone = () => new Response(null, { status: 404 });
  const by = (first, second) => ({ fetch: async (url) => (url.includes('minecraftservices') ? first() : second()) });
  assert.deepEqual(await lookupName(id(1), by(gone, () => new Response(null, { status: 204 }))), { status: 'missing' });
  assert.deepEqual(await lookupName(id(1), by(gone, () => Response.json({ id: id(1), name: 'Steve' }))), { status: 'ok', name: 'Steve' });
  assert.deepEqual(await lookupName(id(1), by(gone, () => new Response('', { status: 503 }))), { status: 'failed' });
});

test('a check is due by the stored time of the last one', () => {
  const report = { checkedAt: 100 * DAY, retryAt: null };
  assert.equal(isDue(null, 0), true);
  assert.equal(isDue(report, 100 * DAY + HOUR), false);
  assert.equal(isDue(report, 101 * DAY), true);
  assert.equal(isDue({ ...report, retryAt: 100 * DAY + HOUR }, 100 * DAY + HOUR), true);
  assert.equal(isDue(report, 90 * DAY), true, 'the clock had been wrong');
});

test('a restart neither repeats nor forgets a check', async (t) => {
  const s = setup(t, [['A', 1]], { 1: 'A' });
  await s.tracker.check();
  const again = createNameTracker(s.store, { fetch: async () => assert.fail('asked too early'), now: () => s.clock.now + 23 * HOUR });
  assert.equal(again.tick(), null);
});

test('stopping in the middle of a check writes nothing', async (t) => {
  const s = setup(t, [['A', 1], ['B', 2]], { 1: 'A2', 2: () => { s.tracker.stop(); return new Response(null, { status: 404 }); } });
  await s.tracker.check();
  assert.deepEqual(s.names(), ['A', 'B']);
  assert.equal(s.report(), null);
});

test('former names in the console, the public data and exported files', async (t) => {
  const mojang = { 7: 'Renamed', 8: 'Other' };
  const fetch0 = async (url) => {
    const uuid = String(url).split('/').at(-1);
    return mojang[Number(uuid)] ? Response.json({ id: uuid, name: mojang[Number(uuid)] }) : new Response(null, { status: 404 });
  };
  const close = async () => {
    app.names.stop();
    app.server.closeAllConnections();
    await new Promise((resolve) => { app.server.close(resolve); });
    app.store.close();
  };
  const app = createApp({ dataDir: tempDir(t, close), secureCookie: false, fetch: fetch0, nameOptions: { gap: 0 } });
  await app.auth.setPassword('local-test-password');
  await new Promise((resolve) => { app.server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${app.server.address().port}/api/`;
  let cookie = '';
  const api = async (method, path, body) => {
    const res = await fetch(`${base}console/${path}`, { method, headers: { Cookie: cookie, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
    if (path === 'login') [cookie] = res.headers.get('set-cookie').split(';');
    return { status: res.status, ...await res.json() };
  };
  const everyone = (state) => state.factions.flatMap((f) => f.members);
  const find = (state, name) => everyone(state).find((m) => m.name === name);
  const published = async () => everyone(await (await fetch(`${base}parliament`)).json());

  for (const [method, path] of [['GET', 'names'], ['POST', 'names/check'], ['GET', 'names/profile?uuid=1']]) {
    assert.equal((await api(method, path)).status, 401, path);
  }
  await api('POST', 'login', { password: 'local-test-password' });
  let { state } = await api('GET', 'state');
  assert.ok(everyone(state).every((m) => !('formerNames' in m)), 'the field is absent when there is none');

  // Someone listed under a name without an account: filling in the UUID and the present name keeps the old one.
  const lost = everyone(state).find((m) => !m.uuid);
  assert.deepEqual(await api('GET', `names/profile?uuid=${id(7)}`), { status: 200, uuid: id(7), name: 'Renamed' });
  assert.equal((await api('GET', `names/profile?uuid=${id(9)}`)).status, 422);
  assert.equal((await api('GET', 'names/profile?uuid=nonsense')).status, 422);
  ({ state } = await api('PATCH', `members/${lost.id}`, { name: 'Renamed', uuid: id(7) }));
  assert.deepEqual(find(state, 'Renamed').formerNames, [lost.name]);

  // By hand, same account: noted. Only the case, or another account: not noted.
  ({ state } = await api('PATCH', `members/${lost.id}`, { name: 'ByHand' }));
  assert.deepEqual(find(state, 'ByHand').formerNames, ['Renamed', lost.name]);
  ({ state } = await api('PATCH', `members/${lost.id}`, { name: 'BYHAND', uuid: id(7) }));
  assert.deepEqual(find(state, 'BYHAND').formerNames, ['Renamed', lost.name]);
  ({ state } = await api('PATCH', `members/${lost.id}`, { name: 'Other', uuid: id(8) }));
  assert.ok(!('formerNames' in find(state, 'Other')));
  ({ state } = await api('PATCH', `members/${lost.id}`, { name: 'BYHAND', uuid: id(7) }));
  assert.deepEqual(find(state, 'BYHAND').formerNames, ['Renamed', lost.name]);

  // Shown to visitors, in the data and in the page.
  assert.deepEqual((await published()).find((m) => m.name === 'BYHAND').formerNames, ['Renamed', lost.name]);
  assert.ok((await (await fetch(base.replace('/api/', '/'))).text()).includes(`"formerNames":["Renamed","${lost.name}"]`));

  // Deleting a wrong one.
  ({ state } = await api('PATCH', `members/${lost.id}`, { forgetNames: ['nobody', 'renamed'] }));
  assert.deepEqual(find(state, 'BYHAND').formerNames, [lost.name]);

  // Survives delete + undo, an export and import, and importing an older file without the field.
  const { removed } = await api('DELETE', `members/${lost.id}`);
  ({ state } = await api('POST', 'members/restore', removed));
  assert.deepEqual(find(state, 'BYHAND').formerNames, [lost.name]);
  const exported = structuredClone(state);
  const old = structuredClone(state);
  everyone(old).forEach((m) => { delete m.formerNames; });
  assert.deepEqual((await api('PUT', 'import', old)).state, exported);
  find(exported, 'BYHAND').formerNames = ['Second', 'First'];
  assert.deepEqual((await api('PUT', 'import', exported)).state, exported, 'the file decides, in its order');
  find(exported, 'BYHAND').formerNames = ['a/b'];
  assert.equal((await api('PUT', 'import', exported)).status, 422);
  assert.deepEqual(find((await api('GET', 'state')).state, 'BYHAND').formerNames, ['Second', 'First']);

  // The button: starts in the background, and the result can be read afterwards.
  const started = await api('POST', 'names/check');
  assert.ok(started.running && !started.state);
  await app.names.check();
  const { running, report } = await api('GET', 'names');
  assert.equal(running, null);
  assert.deepEqual(report.renames.map(({ from, to }) => [from, to]), [['BYHAND', 'Renamed']]);
  assert.deepEqual((await published()).find((m) => m.name === 'Renamed').formerNames, ['BYHAND', 'Second', 'First']);
});
