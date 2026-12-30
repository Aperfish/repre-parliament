import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { createFakeBlog } from '../dev/fake-blog.js';
import { createApp } from '../server/app.js';

const PASSWORD = 'local-test-password';
const KNOWN = { newcomer: 'c'.repeat(32), renamed_now: null, late_one: 'd'.repeat(32) };
const net = globalThis.fetch;
let mojangUp = true;
const outside = [];
const fakeFetch = async (url, options = {}) => {
  if (!String(url).includes('mojang')) { outside.push({ url: String(url), cookie: options.headers?.Cookie }); return net(url, options); }
  if (!mojangUp) throw new Error('offline');
  return Response.json(JSON.parse(options.body).filter((n) => KNOWN[n.toLowerCase()]).map((n) => ({ name: n.toLowerCase() === 'newcomer' ? 'NewComer' : n, id: KNOWN[n.toLowerCase()] })));
};
const listen = async (server) => { await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); return server.address().port; };
const stop = async (server) => { server.closeAllConnections(); await new Promise((r) => { server.close(r); }); };

let app; let blog; let dir; let site; let blogUrl; let cnUrl; let editor; let clock = 0;
const realNow = Date.now;

const raw = (method, url, { body, cookie, origin, headers } = {}) => net(url, {
  method, redirect: 'manual',
  headers: { ...(cookie && { Cookie: cookie }), ...(origin && { Origin: origin }), ...(body && { 'Content-Type': 'application/json' }), ...headers },
  body: body && JSON.stringify(body),
});
const jsonOf = async (res) => ({ status: res.status, body: await res.json() });
const cookiesOf = (res) => Object.fromEntries(res.headers.getSetCookie().map((c) => c.split(';')[0].split(/=(.*)/s)));

/** Walks the redirects as a browser with this blog session would, up to the callback. */
const reachCallback = async (session, { via = '', cookie } = {}) => {
  const start = await raw('GET', `${site}/auth/login${via}`, { cookie });
  const nonce = cookiesOf(start).repre_login;
  const bridge = await raw('GET', start.headers.get('location'), { cookie: session && `SESSION=${session}` });
  return { nonce, start, bridge, to: bridge.headers.get('location') };
};
const signIn = async (name) => {
  if (!blog.users.has(name)) blog.addUser(name);
  const { nonce, to } = await reachCallback(blog.signIn(name));
  const done = await raw('GET', to, { cookie: `repre_login=${nonce}` });
  assert.equal(done.headers.get('location'), `${site}/#account`);
  return `repre_account=${cookiesOf(done).repre_account}`;
};
const mine = (cookie, method = 'GET', action = '', body, origin = site) => raw(method, `${site}/api/account${action && `/${action}`}`, { cookie, body, origin }).then(jsonOf);
const claim = (cookie, name) => mine(cookie, 'POST', 'claim', { name });
const desk = (method, path, body) => raw(method, `${site}/api/console/${path}`, { cookie: editor, body }).then(jsonOf);
const queue = async () => (await desk('GET', 'state')).body.claims;
const pendingOf = async (username) => (await queue()).pending.find((c) => c.username === username);
const approvedOf = async (username) => (await queue()).approved.find((c) => c.username === username);
const approve = async (username, extra = {}) => { const c = await pendingOf(username); return desk('PATCH', `claims/${c.id}`, { action: 'approve', memberId: c.member?.id ?? null, ...extra }); };
const publicState = async () => (await net(`${site}/api/parliament`)).json();
const publicMember = async (name) => (await publicState()).factions.flatMap((f) => f.members).find((m) => m.name === name);

before(async () => {
  Date.now = () => realNow() + clock;
  dir = mkdtempSync(join(tmpdir(), 'repre-accounts-'));
  blog = createFakeBlog({});
  const blogPort = await listen(blog.server);
  blogUrl = `http://localhost:${blogPort}`;
  cnUrl = `http://127.0.0.1:${blogPort}`; // the same blog under its second name
  // The site has to know its own address first, so its port is picked before the app exists.
  const { createServer } = await import('node:http');
  const probe = createServer();
  const port = await listen(probe);
  await stop(probe);
  site = `http://127.0.0.1:${port}`;
  blog.site = site;
  app = createApp({ dataDir: dir, secureCookie: false, fetch: fakeFetch, accounts: { publicUrl: site, haloUrl: blogUrl, blogUrls: [blogUrl, cnUrl] } });
  await new Promise((r) => { app.server.listen(port, '127.0.0.1', r); });
  await app.auth.setPassword(PASSWORD);
  editor = (await raw('POST', `${site}/api/console/login`, { body: { password: PASSWORD } })).headers.get('set-cookie').split(';')[0];
  assert.equal((await queue()).auto, true, 'on from the start');
  assert.equal((await desk('PATCH', 'claims', { auto: false })).body.claims.auto, false); // most tests are about an editor's decisions
});
after(async () => {
  Date.now = realNow;
  await Promise.all([stop(app.server), stop(blog.server)]);
  app.store.close();
  rmSync(dir, { recursive: true, force: true });
});

test('signing in: the blog says who it is, and only name, display name and picture are kept', async () => {
  blog.addUser('alice', { displayName: '爱丽丝\u202e', avatar: '/upload/a.png' });
  const session = blog.signIn('alice');
  const { start, bridge, nonce, to } = await reachCallback(session);
  assert.equal(start.status, 302);
  assert.match(start.headers.getSetCookie()[0], /^repre_login=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1800$/);
  const state = createHash('sha256').update(nonce).digest('base64url');
  assert.equal(start.headers.get('location'), `${blogUrl}/repre-connect?state=${state}`, 'only the hash of the nonce leaves the browser');
  assert.match(to, new RegExp(`^${site}/auth/callback\\?code=[\\w-]{43}&state=${state}$`));
  for (const res of [start, bridge]) assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(bridge.headers.getSetCookie().length, 0);

  const done = await raw('GET', to, { cookie: `repre_login=${nonce}` });
  const set = done.headers.getSetCookie();
  assert.match(set[0], /^repre_login=; .*Max-Age=0/);
  assert.match(set[1], /^repre_account=[\w-]{43}; Path=\/; HttpOnly; SameSite=Strict; Max-Age=604800$/);
  const { body } = await mine(set[1].split(';')[0]);
  assert.deepEqual(body.user, { username: 'alice', displayName: '爱丽丝', avatar: `${blogUrl}/upload/a.png?width=400` });
  assert.equal(body.claim, null);
  assert.deepEqual((await mine('')).body, { enabled: true, blogs: [new URL(blogUrl).host, new URL(cnUrl).host], signedIn: false, auto: false });

  const page = await net(`${site}/`);
  assert.ok(page.headers.get('content-security-policy').includes(`img-src 'self' ${blogUrl} ${cnUrl} data:`));
  assert.ok(!readdirSync(dir).some((f) => f.startsWith('parliament.db') && ['private.example', '13800000000', session].some((s) => readFileSync(join(dir, f)).includes(s))), 'no e-mail, phone or blog session on disk');
});

test("Halo's cookie goes to Halo and nowhere else, alone", async () => {
  const session = blog.signIn('alice');
  outside.length = 0;
  const logged = [];
  const { error, log } = console;
  console.error = console.log = (...args) => logged.push(args.map(String).join(' '));
  try {
    await raw('GET', `${blogUrl}/repre-connect?state=${'a'.repeat(43)}`, { cookie: `SESSION=${session}; remember-me=long-lived` });
    blog.broken = true;
    const res = await raw('GET', `${blogUrl}/repre-connect?state=${'a'.repeat(43)}`, { cookie: `SESSION=${session}` });
    assert.equal(res.headers.get('location'), `${site}/#login=unavailable`);
  } finally { blog.broken = false; console.error = error; console.log = log; }
  assert.deepEqual(outside, [1, 2].map(() => ({ url: `${blogUrl}/apis/uc.api.halo.run/v1alpha1/users/-`, cookie: `SESSION=${session}` })));
  assert.ok(!blog.seen.some((r) => /remember-me/.test(r.headers.cookie ?? '')));
  assert.equal(logged.length, 1);
  assert.ok(!logged[0].includes(session));
});

test('without a blog session the blog address shows a page that fetches one, under a policy of its own', async () => {
  for (const session of [undefined, 'made-up', blog.signIn(undefined)]) {
    const { bridge } = await reachCallback(session);
    assert.equal(bridge.status, 200);
    assert.equal(bridge.headers.get('cache-control'), 'no-store, no-transform');
    const page = await bridge.text();
    const script = page.match(/<script[^>]*>([\s\S]*)<\/script>/)[1];
    const policy = bridge.headers.get('content-security-policy');
    assert.ok(policy.includes(`script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'`));
    assert.match(policy, /default-src 'none'.*frame-ancestors 'none'/);
  }
  const hostile = await raw('GET', `${blogUrl}/repre-connect?state=${'a'.repeat(43)}&x=</script><script>alert(1)`);
  assert.ok(!(await hostile.text()).includes('alert(1)'), 'nothing from the address ends up in the page');
});

test('that page finds out from the browser where to go next', async () => {
  const { bridge } = await reachCallback();
  const script = (await bridge.text()).match(/<script[^>]*>([\s\S]*)<\/script>/)[1];
  const run = (search, answer) => new Promise((resolve) => {
    const asked = [];
    const get = async (url) => { asked.push(url); return answer(); };
    new Function('location', 'fetch', script)({ search, replace: (to) => resolve({ to, asked }) }, get);
  });
  const as = (name) => async () => Response.json({ user: { metadata: { name } } });
  const back = '/repre-connect?tried=1&state=S';
  const login = `/login?redirect_uri=${encodeURIComponent(back)}`;
  assert.equal((await run('?state=S', as('anonymousUser'))).to, login);
  assert.equal((await run('?state=S', async () => { throw new Error('two-factor step still open'); })).to, login);
  assert.equal((await run('?state=S', as('alice'))).to, back, '"remember me" has just renewed the session');
  assert.equal((await run('?tried=1&state=S', as('alice'))).to, `${site}/#login=unavailable`, 'no endless loop when the proxy drops the cookie');
  const signup = await run('?state=S&signup=1', as('anonymousUser'));
  assert.deepEqual([signup.to, signup.asked.at(-1)], ['/signup', login], 'Halo is told the way back before the form');
  assert.equal((await run('?state=//evil.example', as('alice'))).to, '/repre-connect?tried=1&state=%2F%2Fevil.example');
});

test('a code needs the browser that asked for it, works once, and only for a minute', async () => {
  const session = blog.signIn('alice');
  const refused = async (to, cookie) => {
    const res = await raw('GET', to, { cookie });
    assert.equal(res.headers.get('location'), `${site}/#login=expired`);
    assert.equal(res.headers.getSetCookie().length, 0);
  };
  let { nonce, to } = await reachCallback(session);
  const other = await reachCallback(session);
  await refused(to, `repre_login=${other.nonce}`); // someone else's browser: login CSRF
  await refused(to, `repre_login=${nonce}`); // and the attempt used the code up
  await refused(other.to.replace(/state=.*/, `state=${new URL(to).searchParams.get('state')}`), `repre_login=${nonce}`); // a code moved to another state
  ({ nonce, to } = await reachCallback(session));
  await refused(to); // no cookie at all
  ({ nonce, to } = await reachCallback(session));
  assert.equal((await raw('GET', to, { cookie: `repre_login=${nonce}` })).headers.get('location'), `${site}/#account`);
  await refused(to, `repre_login=${nonce}`); // replay
  ({ nonce, to } = await reachCallback(session));
  clock += 61_000;
  await refused(to, `repre_login=${nonce}`);
  await refused(`${site}/auth/callback`, `repre_login=${nonce}`);
  assert.equal((await reachCallback(session, { cookie: `repre_login=${nonce}` })).nonce, nonce, 'a second tab does not cut off the first');
});

test('anonymous, disabled and hidden users stay out', async () => {
  blog.addUser('banned', { disabled: true });
  blog.addUser('ghost', {}, { labels: { 'halo.run/hidden-user': 'true' } });
  for (const name of ['banned', 'ghost']) assert.equal((await reachCallback(blog.signIn(name))).to, `${site}/#login=refused`);
});

test('no address outside the fixed list is ever redirected to', async () => {
  const at = async (query) => new URL((await raw('GET', `${site}/auth/login${query}`)).headers.get('location')).origin;
  assert.equal(await at(`?via=${new URL(cnUrl).host}`), cnUrl);
  for (const query of ['?via=evil.example', '?via=//evil.example', '?redirect=https://evil.example', '?via=evil.example&to=https://evil.example']) assert.equal(await at(query), blogUrl);
  const session = blog.signIn('alice');
  for (const extra of ['&redirect_uri=https://evil.example', '&return=//evil.example', '&home=evil.example']) {
    const res = await raw('GET', `${blogUrl}/repre-connect?state=${'a'.repeat(43)}${extra}`, { cookie: `SESSION=${session}` });
    assert.equal(new URL(res.headers.get('location')).origin, site);
  }
  for (const state of ['', '?state=short', '?state=https://evil.example/']) assert.equal((await raw('GET', `${blogUrl}/repre-connect${state}`, { cookie: `SESSION=${session}` })).headers.get('location'), `${site}/#login=expired`);
  // The bridge answers under the blog's names only, not under this site's or an invented one.
  assert.equal((await raw('GET', `${site}/repre-connect?state=${'a'.repeat(43)}`, { cookie: `SESSION=${session}` })).status, 404);
  // Speculative loading must not use up a sign-in, and nothing here can be posted to.
  assert.equal((await raw('GET', `${site}/auth/login`, { headers: { 'Sec-Purpose': 'prefetch;anonymous-client-ip' } })).status, 503);
  assert.equal((await raw('POST', `${site}/auth/callback`)).status, 405);
});

test('writes need a session and exactly this origin, and the two kinds of session do not mix', async () => {
  const cookie = await signIn('alice');
  for (const origin of [undefined, 'null', 'https://evil.example', blogUrl, site.replace('http:', 'https:')]) {
    for (const [method, action] of [['POST', 'claim'], ['DELETE', 'claim'], ['PUT', 'bio'], ['POST', 'logout']]) assert.equal((await mine(cookie, method, action, { name: 'sd_dt' }, origin ?? null)).status, 403, `${origin} ${action}`);
  }
  for (const bad of ['', 'repre_account=nope', editor]) assert.equal((await mine(bad, 'POST', 'claim', { name: 'sd_dt' })).status, 401);
  const value = cookie.split('=')[1];
  assert.equal((await raw('GET', `${site}/api/console/state`, { cookie: `repre_session=${value}` })).status, 401);
  assert.equal((await raw('GET', `${site}/api/console/state`, { cookie })).status, 401);
  assert.equal((await mine(editor.replace('repre_session', 'repre_account'))).body.signedIn, false);

  const out = await raw('POST', `${site}/api/account/logout`, { cookie, origin: site });
  assert.match(out.headers.get('set-cookie'), /^repre_account=; .*Max-Age=0/);
  assert.equal((await mine(cookie)).body.signedIn, false, 'the session is gone on the server too');
  const later = await signIn('alice');
  clock += 7 * 24 * 60 * 60 * 1000;
  assert.equal((await mine(later)).body.signedIn, false);
  editor = (await raw('POST', `${site}/api/console/login`, { body: { password: PASSWORD } })).headers.get('set-cookie').split(';')[0];
});

test('a claim waits for an editor; then the player writes their own bio and nothing else', async () => {
  const alice = await signIn('alice');
  assert.equal((await claim(alice, 'a/b')).status, 422);
  const sent = await claim(alice, 'SD_DT');
  assert.equal(sent.status, 200);
  assert.equal(sent.body.claim.status, 'pending');
  assert.equal(sent.body.claim.name, 'sd_dt');
  assert.equal(sent.body.claim.member.faction.name.length > 0, true);
  assert.equal((await publicMember('sd_dt')).claimed, undefined, 'waiting claims are not public');
  assert.equal((await mine(alice, 'PUT', 'bio', { bio: '抢先' })).status, 422);
  assert.equal((await claim(alice, 'Aperfish')).status, 422, 'one at a time');

  assert.equal((await approve('alice', { memberId: 'someone-else' })).status, 422, 'only what the editor was shown');
  const ok = await approve('alice');
  assert.equal(ok.status, 200);
  assert.deepEqual(ok.body.claims.pending, []);
  assert.deepEqual([ok.body.claims.approved[0].username, ok.body.claims.approved[0].verifiedBy], ['alice', 'admin']);
  assert.equal((await publicMember('sd_dt')).claimed, true);

  const before = await publicMember('sd_dt');
  const saved = await mine(alice, 'PUT', 'bio', { bio: '<b>你好</b>', title: '镇长', factionId: 'seminar', name: 'x', id: (await publicMember('Aperfish')).id });
  assert.equal(saved.body.claim.member.bio, '<b>你好</b>');
  assert.deepEqual(await publicMember('sd_dt'), { ...before, bio: '<b>你好</b>' });
  assert.equal((await publicMember('Aperfish')).bio, '');
  assert.equal((await mine(alice, 'PUT', 'bio', { bio: '长'.repeat(601) })).status, 422);
  const stranger = await signIn('mallory');
  assert.equal((await mine(stranger, 'PUT', 'bio', { bio: '越权', id: before.id })).status, 422);
  const taken = await claim(stranger, 'sd_dt');
  assert.equal(taken.status, 422);
  assert.ok(!taken.body.error.includes('alice'));
});

test('what is public never says who claimed whom', async () => {
  const texts = await Promise.all(['/', '/api/parliament', '/api/account'].map(async (p) => (await net(site + p)).text()));
  for (const text of texts) assert.doesNotMatch(text, /\balice\b|爱丽丝|mallory|verified|username/i); // \b: a member is called Wualice
  assert.match(texts[0], /"claimed":true/);
  const { state } = (await desk('GET', 'state')).body; // this is what the console exports
  assert.doesNotMatch(JSON.stringify(state), /\balice\b/);
  for (const file of readdirSync(join(dir, 'backups'))) assert.doesNotMatch(readFileSync(join(dir, 'backups', file), 'utf8'), /\balice\b/);
  assert.equal((await raw('GET', `${site}/api/console/state`)).status, 401);
});

test('two people after the same member: one gets it, the other is told', async () => {
  const [bob, carol] = [await signIn('bob'), await signIn('carol')];
  await Promise.all([claim(bob, 'Aperfish'), claim(carol, 'aperfish')]);
  const [b, c] = [await pendingOf('bob'), await pendingOf('carol')];
  const both = await Promise.all([b, c].map((x) => desk('PATCH', `claims/${x.id}`, { action: 'approve', memberId: x.member.id })));
  assert.deepEqual(both.map((r) => r.status).sort(), [200, 422]);
  assert.equal((await queue()).approved.filter((x) => x.member?.name === 'Aperfish').length, 1);
  const states = [(await mine(bob)).body.claim, (await mine(carol)).body.claim].map((x) => x.status).sort();
  assert.deepEqual(states, ['approved', 'rejected']);
  assert.equal((await desk('PATCH', `claims/${b.id}`, { action: 'approve', memberId: b.member.id })).status, 422, 'already handled');
  const winner = (await approvedOf('bob')) ? bob : carol;
  assert.equal((await mine(winner, 'DELETE', 'claim')).body.claim, null, 'released by the player');
  assert.equal((await publicMember('Aperfish')).claimed, undefined);
  assert.equal((await mine(winner, 'PUT', 'bio', { bio: 'x' })).status, 422);
});

test('rejecting gives a reason, revoking ends the rights, and applying is limited to five a day', async () => {
  const dave = await signIn('dave');
  await claim(dave, 'x34s');
  const { id } = await pendingOf('dave');
  assert.equal((await desk('PATCH', `claims/${id}`, { action: 'nonsense' })).status, 422);
  assert.equal((await desk('PATCH', `claims/${id}`, { action: 'reject', reason: '请先在群里说一声' })).status, 200);
  assert.deepEqual([(await mine(dave)).body.claim.status, (await mine(dave)).body.claim.reason], ['rejected', '请先在群里说一声']);
  await claim(dave, 'x34s');
  await approve('dave');
  const { id: approved } = await approvedOf('dave');
  assert.equal((await desk('PATCH', `claims/${approved}`, { action: 'revoke', reason: '认错人了' })).status, 200);
  assert.equal((await mine(dave)).body.claim.status, 'revoked');
  assert.equal((await mine(dave, 'PUT', 'bio', { bio: 'x' })).status, 422);
  for (let i = 0; i < 3; i += 1) {
    assert.equal((await claim(dave, 'x34s')).status, 200);
    assert.equal((await mine(dave, 'DELETE', 'claim')).status, 200);
  }
  assert.equal((await claim(dave, 'x34s')).status, 429);
  clock += 24 * 60 * 60 * 1000;
  assert.equal((await claim(dave, 'x34s')).status, 200);
  await mine(dave, 'DELETE', 'claim');
});

test('an ID that has no seat applies for one', async () => {
  const erin = await signIn('erin');
  const sent = (await claim(erin, 'newcomer')).body.claim;
  assert.deepEqual([sent.status, sent.name, sent.member], ['pending', 'NewComer', null]);
  assert.equal((await approve('erin')).status, 422, 'a faction has to be chosen');
  assert.equal((await approve('erin', { factionId: 'aki' })).status, 200);
  const seated = (await publicState()).factions.find((f) => f.id === 'aki').members.at(-1);
  assert.deepEqual([seated.name, seated.uuid, seated.claimed], ['NewComer', KNOWN.newcomer, true]);

  // Mojang was down when this one was sent: the UUID is looked up again on approval.
  const late = await signIn('late');
  mojangUp = false;
  await claim(late, 'Late_One');
  assert.equal((await pendingOf('late')).uuid, null);
  mojangUp = true;
  assert.equal((await approve('late', { factionId: 'aki' })).status, 200);
  assert.equal((await publicMember('Late_One')).uuid, KNOWN.late_one);

  // Seated by hand while the application was waiting: the editor is asked to look again, then it is an ordinary claim.
  const frank = await signIn('frank');
  await claim(frank, 'offline_guy');
  const { id } = await pendingOf('frank');
  await desk('POST', 'members', { factionId: 'aki', names: ['Offline_Guy'] });
  assert.equal((await desk('PATCH', `claims/${id}`, { action: 'approve', memberId: null, factionId: 'aki' })).status, 422);
  assert.equal((await approve('frank')).status, 200);
  assert.equal((await publicMember('Offline_Guy')).claimed, true);
});

test('a claim follows the UUID through renaming, removal, undo and import', async () => {
  const erin = await signIn('erin');
  const member = await publicMember('NewComer');
  await desk('PATCH', `members/${member.id}`, { name: 'Renamed_Now' });
  assert.equal((await mine(erin)).body.claim.name, 'Renamed_Now');
  assert.equal((await claim(await signIn('mallory'), 'newcomer')).status, 422, 'the old name still leads to the same, claimed player');

  const { state } = (await desk('GET', 'state')).body;
  const { removed } = (await desk('DELETE', `members/${member.id}`)).body;
  let own = (await mine(erin)).body.claim;
  assert.deepEqual([own.status, own.member], ['approved', null]);
  assert.equal((await approvedOf('erin')).member, null);
  assert.equal((await mine(erin, 'PUT', 'bio', { bio: 'x' })).status, 422);
  assert.equal((await claim(await signIn('mallory'), 'newcomer')).status, 422, 'an empty seat does not free the claim');
  // Sent while Mojang was down, so only the approval finds out that this player is somebody else's.
  const nina = await signIn('nina');
  mojangUp = false;
  assert.equal((await claim(nina, 'newcomer')).status, 200);
  mojangUp = true;
  const late = await approve('nina', { factionId: 'aki' });
  assert.deepEqual([late.status, await publicMember('NewComer')], [422, undefined], 'and nobody is seated by the failed attempt');
  assert.match(late.body.error, /已由 erin 认领/);
  await desk('POST', 'members/restore', removed);
  assert.equal((await publicMember('Renamed_Now')).claimed, true);

  const without = { ...state, factions: state.factions.map((f) => ({ ...f, members: f.members.filter((m) => m.uuid !== member.uuid).map(({ claimed, id, ...m }) => m) })) };
  await desk('PUT', 'import', without);
  assert.equal((await mine(erin)).body.claim.member, null);
  assert.equal((await publicMember('sd_dt')).claimed, true, 'new ids after an import, same UUID');
  await desk('PUT', 'import', state);
  own = (await mine(erin)).body.claim;
  assert.equal(own.member.name, 'Renamed_Now');
});

test('without a UUID a claim keeps to the member, and takes the UUID over once there is one', async () => {
  const frank = await signIn('frank');
  let { removed } = (await desk('DELETE', `members/${(await publicMember('Offline_Guy')).id}`)).body;
  await desk('POST', 'members/restore', removed);
  const back = await publicMember('Offline_Guy');
  assert.equal(back.claimed, true, 'undo brings the claim back');

  await desk('PATCH', `members/${back.id}`, { uuid: 'e'.repeat(32) });
  assert.equal((await approvedOf('frank')).uuid, 'e'.repeat(32));
  ({ removed } = (await desk('DELETE', `members/${back.id}`)).body);
  await desk('POST', 'members/restore', { ...removed, id: undefined });
  assert.equal((await mine(frank)).body.claim.member.name, 'Offline_Guy');
  // Another player's UUID on the same row is another person.
  await desk('PATCH', `members/${(await publicMember('Offline_Guy')).id}`, { uuid: 'f'.repeat(32) });
  assert.equal((await mine(frank)).body.claim.member, null);
  assert.equal((await publicMember('Offline_Guy')).claimed, undefined);
});

test('a waiting claim survives its member being removed: it becomes an application for a seat', async () => {
  const gina = await signIn('gina');
  await claim(gina, 'Wualice');
  await desk('DELETE', `members/${(await publicMember('Wualice')).id}`);
  assert.equal((await mine(gina)).body.claim.member, null);
  assert.equal((await approve('gina', { factionId: 'seminar' })).status, 200);
  assert.equal((await publicMember('Wualice')).claimed, true);
});

test('with automatic approval the plain claims take effect at once, and the others still wait for an editor', async () => {
  const [ivan, judy, kate] = [await signIn('ivan'), await signIn('judy'), await signIn('kate')];
  const status = async (who, name) => { const { status: code, body } = await claim(who, name); return body.claim?.status ?? code; };
  const free = (await publicState()).factions.flatMap((f) => f.members).filter((m) => !m.claimed && m.uuid).slice(-4).map((m) => m.name);
  assert.equal(await status(judy, free[1]), 'pending', 'sent while it was off');
  const waiting = (await queue()).pending.length;
  assert.equal((await raw('PATCH', `${site}/api/console/claims`, { body: { auto: true } })).status, 401);
  assert.equal((await desk('PATCH', 'claims', { auto: 'yes' })).status, 422);
  assert.equal((await desk('PATCH', 'claims', { auto: true })).body.claims.pending.length, waiting, 'what already waits is not touched');
  assert.equal((await mine('')).body.auto, true);

  assert.equal(await status(ivan, free[0]), 'approved');
  assert.equal((await approvedOf('ivan')).verifiedBy, 'auto');
  assert.equal((await publicMember(free[0])).claimed, true);
  assert.equal((await mine(ivan, 'PUT', 'bio', { bio: '我来了' })).status, 200);
  assert.equal(await status(kate, free[0]), 422, 'first come, first served');
  assert.equal(await status(kate, free[1]), 'pending', 'judy asks for the same member');
  await mine(kate, 'DELETE', 'claim');
  assert.equal(await status(kate, 'nobody_here'), 'pending', 'a new seat needs a faction');
  await mine(kate, 'DELETE', 'claim');
  assert.equal(await status(kate, free[2]), 'approved', 'applications taken back do not count');

  await mine(ivan, 'DELETE', 'claim');
  assert.equal(await status(ivan, free[0]), 'approved', 'the same member again');
  await mine(ivan, 'DELETE', 'claim');
  assert.equal(await status(ivan, free[3]), 'pending', 'another member than before');
  await desk('PATCH', `claims/${(await approvedOf('kate')).id}`, { action: 'revoke' });
  assert.equal(await status(kate, free[2]), 'pending', 'after an editor ended it');
  await desk('PATCH', `claims/${(await pendingOf('judy')).id}`, { action: 'reject' });
  assert.equal(await status(judy, free[1]), 'pending', 'after an editor turned it down');
  assert.equal((await approve('judy')).body.claims.approved.find((c) => c.username === 'judy').verifiedBy, 'admin');
  for (const name of ['ivan', 'kate']) await desk('PATCH', `claims/${(await pendingOf(name)).id}`, { action: 'reject' });
  await desk('PATCH', 'claims', { auto: false });
});

test('two at the same moment: with automatic approval only one of them gets the member', async () => {
  await desk('PATCH', 'claims', { auto: true });
  const [liam, mona] = [await signIn('liam'), await signIn('mona')];
  const { name } = (await publicState()).factions.flatMap((f) => f.members).find((m) => !m.claimed);
  assert.deepEqual((await Promise.all([claim(liam, name), claim(mona, name)])).map((r) => r.status).sort(), [200, 422]);
  assert.equal((await queue()).approved.filter((c) => c.member?.name === name).length, 1);
  await desk('PATCH', 'claims', { auto: false });
});

test('a blog name registered anew starts from nothing', async () => {
  const gina = await signIn('gina');
  blog.addUser('gina', {}, { creationTimestamp: '2027-01-01T00:00:00Z' });
  const next = await signIn('gina');
  assert.equal((await mine(next)).body.claim, null);
  assert.equal((await mine(gina)).body.signedIn, false);
  assert.equal((await publicMember('Wualice')).claimed, undefined);
});

test('pictures from anywhere but the blog are dropped', async () => {
  for (const [avatar, shown] of [['https://evil.example/x.png', null], ['//evil.example/upload/x.png', null], ['/logout', null], ['/upload/../logout', null], ['javascript:alert(1)', null], [`${cnUrl}/upload/b.png?x=1`, `${blogUrl}/upload/b.png?width=400`]]) {
    blog.addUser('henry', { avatar });
    assert.equal((await mine(await signIn('henry'))).body.user.avatar, shown, avatar);
  }
});

test('in production the cookies carry the __Host- prefix; without settings the feature is off', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'repre-accounts-'));
  const live = createApp({ dataDir: join(folder, 'a'), fetch: fakeFetch, accounts: { publicUrl: 'https://repre.example', haloUrl: blogUrl, blogUrls: ['https://blog.example'] } });
  const off = createApp({ dataDir: join(folder, 'b'), fetch: fakeFetch });
  const [a, b] = [await listen(live.server), await listen(off.server)];
  const res = await raw('GET', `http://127.0.0.1:${a}/auth/login`);
  assert.match(res.headers.get('set-cookie'), /^__Host-repre_login=[\w-]{43}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=1800; Secure$/);
  assert.match(res.headers.get('location'), /^https:\/\/blog\.example\/repre-connect\?state=/);
  assert.deepEqual(await (await net(`http://127.0.0.1:${b}/api/account`)).json(), { enabled: false, blogs: [], signedIn: false });
  for (const path of ['/auth/login', '/auth/callback', '/repre-connect']) assert.equal((await net(`http://127.0.0.1:${b}${path}`)).status, 404);
  for (const x of [live, off]) { await stop(x.server); x.store.close(); }
  rmSync(folder, { recursive: true, force: true });
});
