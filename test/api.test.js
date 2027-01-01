import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { createApp } from '../server/app.js';
import { createAuth } from '../server/auth.js';
import { openStore } from '../server/store.js';

const PASSWORD = 'local-test-password';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const upstream = [];
const fakeFetch = async (url, options = {}) => {
  upstream.push(String(url));
  if (String(url).includes('mojang')) {
    const known = { newbie_1: { name: 'Newbie_1', id: 'a'.repeat(32) } };
    return Response.json(JSON.parse(options.body).map((n) => known[n.toLowerCase()]).filter(Boolean));
  }
  return new Response(PNG, { headers: { 'Content-Type': 'image/png' } });
};

let app; let base; let dir; let cookie;
const call = async (method, path, body, headers = {}) => {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + path, {
    method,
    headers: { ...(cookie && { Cookie: cookie }), ...(body && !raw && { 'Content-Type': 'application/json' }), ...headers },
    body: raw ? body : body && JSON.stringify(body),
  });
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, headers: res.headers, body: type.includes('json') ? await res.json() : await res.text() };
};
const api = (method, path, body, headers) => call(method, `/api/console/${path}`, body, headers);
const faction = (state, id) => state.factions.find((f) => f.id === id);
const names = (f) => f.members.map((m) => m.name);

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'repre-'));
  app = createApp({ dataDir: dir, secureCookie: false, fetch: fakeFetch });
  await new Promise((resolve) => { app.server.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${app.server.address().port}`;
});
after(async () => {
  app.server.closeAllConnections();
  await new Promise((resolve) => { app.server.close(resolve); });
  app.store.close();
  rmSync(dir, { recursive: true, force: true });
});

test('a new install shows the 71 seeded members and refuses the console', async () => {
  const { body } = await call('GET', '/api/parliament');
  assert.deepEqual(body.factions.map((f) => f.members.length), [10, 13, 6, 7, 35]);
  const page = await call('GET', '/');
  assert.match(page.body, /<title>众议院 - 千年科技学院 \| TSL分部<\/title>/);
  assert.ok(page.body.includes('"sd_dt"'));
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(page.headers.get('content-security-policy'), /script-src 'self' 'inline-speculation-rules' https:\/\/static\.cloudflareinsights\.com;/, 'which pages to make ready may stand in the page, scripts may not');
  assert.doesNotMatch((await call('GET', '/console')).headers.get('content-security-policy'), /cloudflareinsights|inline/);

  assert.deepEqual((await api('GET', 'session')).body, { configured: false, signedIn: false });
  assert.equal((await api('POST', 'login', { password: '' })).status, 409);
  for (const [method, path] of [['GET', 'state'], ['POST', 'members'], ['DELETE', 'members/x'], ['PUT', 'import'], ['PATCH', 'settings'], ['POST', 'password'], ['PUT', 'logos/aki']]) {
    assert.equal((await api(method, path, method === 'GET' ? undefined : {})).status, 401, `${method} ${path}`);
  }
});

test('signing in', async () => {
  await app.auth.setPassword(PASSWORD);
  assert.equal((await api('POST', 'login', { password: 'wrong' })).status, 401);
  assert.equal((await api('POST', 'login', { password: PASSWORD }, { Origin: 'https://evil.example' })).status, 403);
  const ok = await api('POST', 'login', { password: PASSWORD });
  assert.equal(ok.status, 200);
  const set = ok.headers.get('set-cookie');
  assert.match(set, /HttpOnly; SameSite=Strict/);
  cookie = set.split(';')[0];
  assert.equal((await api('GET', 'session')).body.signedIn, true);
});

test('adding, editing, moving, deleting and restoring members', async () => {
  let r = await api('POST', 'members', { factionId: 'aki', names: ['newbie_1', 'OfflineGuy'] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body.added, ['Newbie_1', 'OfflineGuy']);
  assert.deepEqual(r.body.withoutIcon, ['OfflineGuy']);
  assert.deepEqual(names(faction(r.body.state, 'aki')).slice(-2), ['Newbie_1', 'OfflineGuy']);

  for (const bad of [['SD_DT'], ['a/b'], ['x y'], ['dup', 'DUP'], []]) {
    assert.equal((await api('POST', 'members', { factionId: 'aki', names: bad })).status, 422, JSON.stringify(bad));
  }
  assert.equal((await api('POST', 'members', { factionId: 'nope', names: ['zzz'] })).status, 422);

  const { id } = faction(r.body.state, 'aki').members.at(-2);
  r = await api('PATCH', `members/${id}`, { title: '议长', bio: '<b>测试</b>', factionId: 'seminar', index: 0 });
  assert.equal(faction(r.body.state, 'seminar').members[0].title, '议长');
  assert.equal(faction(r.body.state, 'aki').members.length, 7);
  assert.ok(!(await call('GET', '/')).body.includes('<b>测试'), 'bio is escaped inside the page');

  r = await api('DELETE', `members/${id}`);
  assert.equal(faction(r.body.state, 'seminar').members.length, 10);
  r = await api('POST', 'members/restore', r.body.removed);
  assert.deepEqual([faction(r.body.state, 'seminar').members[0].name, faction(r.body.state, 'seminar').members[0].bio], ['Newbie_1', '<b>测试</b>']);
});

test('several members are moved at once, and the move can be undone', async () => {
  const order = (state) => state.factions.map((f) => [f.id, names(f)]);
  const { state } = (await api('GET', 'state')).body;
  const [to, from, third] = state.factions.filter((f) => f.members.length > 2);
  const ids = [from.members[2], from.members[0], third.members[1], to.members[0]].map((m) => m.id);
  const done = await api('POST', 'members/move', { ids, factionId: to.id });
  assert.equal(done.body.moved, 3, 'one of them was there already');
  assert.deepEqual(names(faction(done.body.state, to.id)), [...names(to), from.members[2].name, from.members[0].name, third.members[1].name]);
  assert.deepEqual(names(faction(done.body.state, from.id)), names(from).filter((n, i) => i !== 0 && i !== 2));
  // Undone after someone was deleted and someone else was added: neither gets lost or comes back.
  await api('DELETE', `members/${to.members[1].id}`);
  await api('POST', 'members', { factionId: to.id, names: ['Late_Comer'] });
  const undone = (await api('POST', 'members/arrange', { groups: done.body.before })).body.state;
  assert.deepEqual(names(faction(undone, to.id)), [...names(to).filter((n, i) => i !== 1), 'Late_Comer']);
  assert.deepEqual(names(faction(undone, from.id)), names(from));
  for (const [path, body] of [['move', { ids: [], factionId: to.id }], ['move', { ids: ['nobody'], factionId: to.id }], ['move', { ids, factionId: 'nowhere' }], ['arrange', {}], ['arrange', { groups: [{ factionId: 'nowhere', ids }] }]]) {
    assert.equal((await api('POST', `members/${path}`, body)).status, 422);
  }
  assert.deepEqual(order((await api('GET', 'state')).body.state), order(undone));
  // As it was, for the tests that follow.
  await api('DELETE', `members/${faction(undone, to.id).members.at(-1).id}`);
  await api('POST', 'members/restore', { ...to.members[1], factionId: to.id, index: 1 });
  assert.deepEqual(order((await api('GET', 'state')).body.state), order(state));
});

test('factions, logos and settings', async () => {
  let r = await api('POST', 'factions', { name: '新派系', color: '#dcda50' });
  const { id } = r.body;
  assert.equal(r.body.state.factions.at(-1).color, '#DCDA50');
  assert.equal((await api('POST', 'factions', { name: 'x', color: 'red' })).status, 422);
  r = await api('PATCH', `factions/${id}`, { index: 1, description: '说明' });
  assert.equal(r.body.state.factions[1].id, id);

  assert.equal((await api('PUT', `logos/${id}`, Buffer.from('<html><script>1</script>'))).status, 422);
  assert.equal((await api('PUT', `logos/${id}`, Buffer.alloc(600 * 1024))).status, 413);
  r = await api('PUT', `logos/${id}`, Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"/>'));
  const logo = await call('GET', `/logo/${r.body.state.factions[1].logo}`);
  assert.equal(logo.status, 200);
  assert.match(logo.headers.get('content-security-policy'), /sandbox/);
  assert.equal((await call('GET', '/logo/seminar.svg')).status, 200);

  assert.equal((await api('DELETE', 'factions/aki')).status, 422, 'a faction with members stays');
  assert.equal((await api('DELETE', `factions/${id}`)).status, 200);

  assert.equal((await api('PATCH', 'settings', { profileUrl: 'https://zenoxs.cn/player/' })).status, 422);
  assert.equal((await api('PATCH', 'settings', { homeUrl: 'javascript:alert(1)' })).status, 422);
  assert.equal((await api('PATCH', 'settings', { minRows: 7, strategy: 'outer_priority', seatScale: 0.7 })).body.state.settings.minRows, 7);
});

test('export and import round-trip, and a bad file changes nothing', async () => {
  const { state } = (await api('GET', 'state')).body;
  assert.equal((await api('PUT', 'import', { ...state, factions: [...state.factions, { name: 'x', color: '#111111', members: [{ name: 'sd_dt' }] }] })).status, 422);
  assert.deepEqual((await api('GET', 'state')).body.state, state);
  assert.deepEqual((await api('PUT', 'import', state)).body.state, state);
  assert.equal(readdirSync(join(dir, 'backups')).length, 1);
});

test('head icons are fetched once and only for members', async () => {
  const uuid = 'a'.repeat(32);
  const fetched = () => upstream.filter((u) => u.includes('/api/avatar/')).length;
  assert.equal((await call('GET', `/avatar/${'b'.repeat(32)}.png`)).status, 404);
  assert.equal(fetched(), 0);
  await Promise.all([1, 2, 3].map(() => call('GET', `/avatar/${uuid}.png`)));
  assert.equal((await call('GET', `/avatar/${uuid}.png`)).headers.get('content-type'), 'image/png');
  assert.equal(fetched(), 1);
});

test('files outside public/ are not served', async () => {
  for (const path of ['/server/seed.json', '/..%2fserver/seed.json', '/%2e%2e/package.json', '/data/parliament.db', '/logo/..%2f..%2fparliament.db', '/%']) {
    assert.ok([400, 404].includes((await call('GET', path)).status), path);
  }
});

test('pages name their scripts and styles by version, so a cached older one is never mixed in', async () => {
  for (const page of ['/', '/console']) {
    const html = (await call('GET', page)).body;
    const urls = [...html.matchAll(/(?:href|src)="(\/[^"]+\.(?:css|js|svg))"/g)].map((m) => m[1]);
    assert.ok(urls.length >= 5);
    for (const url of urls) {
      assert.match(url, /^\/v\/[0-9a-f]{12}\//);
      assert.equal((await call('GET', url)).status, 200, url);
    }
  }
  assert.equal((await call('GET', '/v/000000000000/house.js')).status, 404);
  assert.equal((await call('GET', '/house.js')).status, 200);
});

test('an unchanged file is not sent again, even after nginx marks its tag weak', async () => {
  for (const path of ['/', '/house.js']) {
    const etag = (await call('GET', path)).headers.get('etag');
    for (const tag of [etag, `W/${etag}`]) assert.equal((await call('GET', path, undefined, { 'If-None-Match': tag })).status, 304);
  }
});

test('a helper has a password of their own, manages the house, and can be shown out', async () => {
  const main = cookie;
  const as = async (password) => { const res = await call('POST', '/api/console/login', { password }, { Cookie: '' }); return { status: res.status, Cookie: res.headers.get('set-cookie')?.split(';')[0] ?? '' }; };
  assert.deepEqual((await api('GET', 'helpers')).body, { helpers: [] });
  for (const bad of [{ name: '小明', password: 'short' }, { name: ' ', password: 'long-enough-1' }, { name: '小明', password: PASSWORD }]) assert.equal((await api('POST', 'helpers', bad)).status, 422, JSON.stringify(bad));
  const made = await api('POST', 'helpers', { name: '小明', password: 'helper-password-1' });
  assert.deepEqual(made.body.helpers.map((h) => [h.name, h.lastAt]), [['小明', null]]);
  assert.doesNotMatch(JSON.stringify(made.body), /hash|scrypt|helper-password/);
  for (const bad of [{ name: '小明', password: 'helper-password-2' }, { name: '小红', password: 'helper-password-1' }]) assert.equal((await api('POST', 'helpers', bad)).status, 422);
  await api('POST', 'helpers', { name: '小红', password: 'helper-password-2' });

  const [ming, hong] = [await as('helper-password-1'), await as('helper-password-2')];
  assert.deepEqual([ming.status, hong.status], [200, 200]);
  const state = await api('GET', 'state', undefined, { Cookie: ming.Cookie });
  assert.deepEqual([state.status, state.body.me], [200, { owner: false, name: '小明' }]);
  assert.deepEqual((await api('GET', 'state')).body.me, { owner: true, name: null });
  const notice = await api('POST', 'notices', { day: '2026-12-30', title: '协管发的' }, { Cookie: ming.Cookie });
  assert.equal(notice.status, 200, 'the daily work is theirs');
  await api('DELETE', `notices/${notice.body.id}`);
  for (const [method, path, body] of [['GET', 'helpers'], ['POST', 'helpers', { name: 'x', password: 'helper-password-3' }], ['DELETE', 'helpers/x'], ['POST', 'password', { current: 'helper-password-1', next: 'taken-over-now' }], ['PUT', 'import', state.body.state], ['PUT', '%69mport', state.body.state]]) {
    assert.equal((await api(method, path, body, { Cookie: ming.Cookie })).status, 403, `${method} ${path}`);
  }
  assert.equal((await api('POST', 'password', { current: 'helper-password-1', next: 'taken-over-now' })).status, 422, "a helper's password is not the main one");
  assert.doesNotMatch(JSON.stringify(state.body.state), /小明|scrypt/, 'exports know nothing of them');
  for (const file of readdirSync(join(dir, 'backups'))) assert.doesNotMatch(readFileSync(join(dir, 'backups', file), 'utf8'), /小明|scrypt/);

  const { helpers } = (await api('GET', 'helpers')).body;
  assert.ok(helpers.every((h) => h.lastAt));
  assert.equal((await api('DELETE', `helpers/${helpers[0].id}`)).body.helpers.length, 1);
  assert.equal((await api('GET', 'state', undefined, { Cookie: ming.Cookie })).status, 401, 'signed out at once');
  assert.equal((await as('helper-password-1')).status, 401);
  assert.equal((await api('GET', 'state', undefined, { Cookie: hong.Cookie })).status, 200, 'the others stay');
  assert.equal((await api('DELETE', `helpers/${helpers[0].id}`)).status, 422);
  assert.equal(cookie, main);
});

test('sessions from before there were helpers stay those of the main password', () => {
  const old = mkdtempSync(join(tmpdir(), 'repre-old-'));
  const first = openStore(old);
  first.db.exec('ALTER TABLE sessions DROP COLUMN helper_id');
  first.db.prepare('INSERT INTO sessions VALUES (?, ?)').run('abc', Date.now() + 60_000);
  first.close();
  const again = openStore(old);
  try { assert.deepEqual(again.sessionOf('abc'), { owner: true, name: null }); } finally { again.close(); rmSync(old, { recursive: true, force: true }); }
});

test('the main password can be set before the site has ever run, and when nobody can get in', async () => {
  const fresh = mkdtempSync(join(tmpdir(), 'repre-fresh-'));
  const store = openStore(fresh);
  try {
    const auth = createAuth(store);
    for (const password of ['the-first-password', 'the-second-password']) { await auth.setPassword(password); assert.ok((await auth.login('::1', password)).token); }
  } finally { store.close(); rmSync(fresh, { recursive: true, force: true }); }
});

test('changing the password ends every session, and guessing is limited', async () => {
  assert.equal((await api('POST', 'password', { current: PASSWORD, next: 'short' })).status, 422);
  assert.equal((await api('POST', 'password', { current: 'nope', next: `${PASSWORD}-2` })).status, 422);
  assert.equal((await api('POST', 'password', { current: PASSWORD, next: `${PASSWORD}-2` })).status, 200);
  assert.equal((await api('GET', 'state')).status, 401);
  const statuses = [];
  for (let i = 0; i < 7; i += 1) statuses.push((await api('POST', 'login', { password: `guess ${i}` }, { 'X-Real-IP': '203.0.113.9' })).status);
  assert.deepEqual(statuses, [401, 401, 401, 401, 401, 401, 429]);
  assert.equal((await api('POST', 'login', { password: `${PASSWORD}-2` }, { 'X-Real-IP': '203.0.113.9' })).status, 429);
  assert.equal((await api('POST', 'login', { password: `${PASSWORD}-2` }, { 'X-Real-IP': '203.0.113.10' })).status, 200);
});
