import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { createFakeBlog } from '../dev/fake-blog.js';
import { createApp } from '../server/app.js';

const PASSWORD = 'local-test-password';
const net = globalThis.fetch;
const fakeFetch = async (url, options) => (/mojang|zenoxs/.test(String(url)) ? Response.json([]) : net(url, options));
const listen = async (server) => { await new Promise((r) => { server.listen(0, '127.0.0.1', r); }); return server.address().port; };
const stop = async (server) => { server.closeAllConnections(); await new Promise((r) => { server.close(r); }); };
let app; let blog; let dir; let site; let owner;

const api = async (method, path, body, cookie = owner, headers = {}) => {
  const res = await net(`${site}/api/console/${path}`, { method, headers: { Cookie: cookie, ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json(), cookie: res.headers.get('set-cookie')?.split(';')[0] };
};
const cookiesOf = (res) => Object.fromEntries(res.headers.getSetCookie().map((c) => c.split(';')[0].split(/=(.*)/s)));
/** Signs in on the blog, coming from the console; the cookie this site then sets. */
const blogCookie = async (name) => {
  if (!blog.users.has(name)) blog.addUser(name);
  const go = (url, cookie) => net(url, { redirect: 'manual', headers: { Cookie: cookie } });
  const start = await go(`${site}/auth/login?from=console`, '');
  const set = cookiesOf(start);
  const bridge = await go(start.headers.get('location'), `SESSION=${blog.signIn(name)}`);
  const done = await go(bridge.headers.get('location'), `repre_login=${set.repre_login}; repre_from=${set.repre_from}`);
  assert.equal(done.headers.get('location'), `${site}/console#blog`);
  return `repre_account=${cookiesOf(done).repre_account}`;
};
const mcp = async (secret, method, params, headers = {}) => {
  const res = await net(`${site}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}`, 'X-Real-IP': '203.0.113.9', ...headers }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const text = await res.text();
  return { status: res.status, body: text && JSON.parse(text) };
};
const tool = async (secret, name, args = {}) => { const { body } = await mcp(secret, 'tools/call', { name, arguments: args }); return { error: body.result.isError && body.result.content[0].text, ...body.result.structuredContent }; };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'repre-editors-'));
  blog = createFakeBlog({});
  const blogUrl = `http://localhost:${await listen(blog.server)}`;
  const probe = createServer();
  const port = await listen(probe);
  await stop(probe);
  site = `http://127.0.0.1:${port}`;
  blog.site = site;
  app = createApp({ dataDir: dir, secureCookie: false, fetch: fakeFetch, accounts: { publicUrl: site, haloUrl: blogUrl, blogUrls: [blogUrl] } });
  await new Promise((r) => { app.server.listen(port, '127.0.0.1', r); });
  await app.auth.setPassword(PASSWORD);
  owner = (await api('POST', 'login', { password: PASSWORD }, '')).cookie;
  for (const n of [1, 2]) await api('POST', 'helpers', { name: `协管${n}`, password: `helper-password-${n}` });
});
after(async () => { await stop(app.server); await stop(blog.server); app.store.close(); rmSync(dir, { recursive: true, force: true }); });
const helpers = async () => (await api('GET', 'helpers')).body.helpers;

test('a helper binds a blog account once, and then needs no password', async () => {
  const alice = await blogCookie('alice');
  assert.deepEqual((await api('GET', 'session', undefined, alice)).body.blog, { account: { username: 'alice', displayName: 'alice' }, boundTo: null });
  assert.equal((await api('POST', 'login/account', {}, alice)).status, 403, 'an account alone is nobody here');
  assert.equal((await api('POST', 'login', { password: 'wrong', bind: 'alice' }, alice)).status, 401);
  assert.equal((await api('POST', 'login', { password: 'helper-password-1', bind: 'mallory' }, alice)).status, 409, 'only the account one is signed in with');
  assert.equal((await api('POST', 'login/account', {}, alice)).status, 403);

  const bound = await api('POST', 'login', { password: 'helper-password-1', bind: 'alice' }, alice);
  assert.equal(bound.status, 200);
  const again = await api('POST', 'login/account', {}, alice);
  assert.equal(again.status, 200);
  assert.deepEqual((await api('GET', 'state', undefined, again.cookie)).body.me, { owner: false, name: '协管1' });
  assert.equal((await api('GET', 'helpers', undefined, again.cookie)).status, 403, 'a helper, no more');
  assert.equal((await api('POST', 'login/account', {}, alice, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await api('POST', 'login/account', {}, '')).status, 403);

  assert.equal((await api('POST', 'login', { password: 'helper-password-2', bind: 'alice' }, alice)).status, 422, 'one account, one helper');
  assert.deepEqual((await helpers()).map((h) => h.account?.username ?? null), ['alice', null]);
});

test('unbinding signs out, and a name registered anew on the blog inherits nothing', async () => {
  const alice = await blogCookie('alice');
  const in1 = (await api('POST', 'login/account', {}, alice)).cookie;
  const in2 = (await api('POST', 'login/account', {}, alice)).cookie;
  assert.equal((await api('DELETE', 'account', undefined, in1)).body.account, null);
  assert.equal((await api('GET', 'state', undefined, in1)).status, 200, 'where it was asked for');
  assert.equal((await api('GET', 'state', undefined, in2)).status, 401);
  assert.equal((await api('POST', 'login/account', {}, alice)).status, 403);

  await api('POST', 'login', { password: 'helper-password-1', bind: 'alice' }, alice);
  const [{ id }] = await helpers();
  assert.equal((await api('DELETE', `helpers/${id}/account`)).body.helpers.length, 2, 'the owner unbinds, the helper stays');
  assert.equal((await api('GET', 'state', undefined, in1)).status, 401);

  await api('POST', 'login', { password: 'helper-password-1', bind: 'alice' }, alice);
  blog.users.get('alice').metadata.creationTimestamp = '2026-09-09T00:00:00Z';
  const other = await blogCookie('alice');
  assert.equal((await api('POST', 'login/account', {}, other)).status, 403);
  await api('POST', 'login', { password: 'helper-password-1', bind: 'alice' }, other);
});

test('agents speak MCP with a key of their own', async () => {
  const in1 = (await api('POST', 'login', { password: 'helper-password-1' }, '')).cookie;
  const made = await api('POST', 'keys', { name: 'Claude', write: true }, in1);
  const { secret } = made.body;
  assert.match(secret, /^tsl_[\w-]{43}$/);
  const reader = (await api('POST', 'keys', { name: '只读' }, in1)).body.secret;
  assert.deepEqual(made.body.keys.map((k) => [k.name, k.write, k.mine]), [['Claude', true, true]]);
  assert.doesNotMatch(JSON.stringify((await api('GET', 'keys')).body), /hash|tsl_/);
  assert.equal((await api('POST', 'keys', { name: ' ' }, in1)).status, 422);

  const hello = await mcp(secret, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } });
  assert.equal(hello.body.result.protocolVersion, '2025-06-18');
  assert.equal((await mcp(secret, 'initialize', { protocolVersion: '1999-01-01' })).body.result.protocolVersion, '2025-11-25');
  assert.equal((await net(`${site}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` }, body: '{"jsonrpc":"2.0","method":"notifications/initialized"}' })).status, 202);
  assert.equal((await mcp(secret, 'tools/list', {}, { 'MCP-Protocol-Version': '2026-07-28' })).status, 400);
  assert.equal((await mcp(secret, 'tools/list', {}, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await mcp(secret, 'nope')).body.error.code, -32601);
  assert.equal((await net(`${site}/mcp`, { headers: { Authorization: `Bearer ${secret}` } })).status, 405);
  for (const bad of ['', 'tsl_x', `${secret}x`]) assert.equal((await mcp(bad, 'tools/list')).status, 401);
  assert.equal((await net(`${site}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${secret}` }, body: '{' })).status, 400);

  const names = async (s) => (await mcp(s, 'tools/list')).body.result.tools.map((t) => t.name);
  const listed = (await mcp(reader, 'tools/list')).body.result.tools;
  assert.equal(listed.find((t) => t.name === 'get_feed')?.annotations.readOnlyHint, true);
  assert.ok(listed.find((t) => t.name === 'preview_changes').inputSchema.properties.operations.items.properties.op.enum.includes('faction.add'));
  assert.match((await tool(reader, 'faction.add')).error, /没有这个工具/);
  const { homeUrl, town } = app.store.state().settings;
  for (const [key, about] of Object.entries({ updates: undefined, community: undefined, policies: homeUrl, town })) {
    app.store.setFeed(key, { at: Date.now(), about, data: key === 'community' ? { posts: [] } : [] });
  }
  const feed = await net(`${site}/api/feed`);
  assert.equal(feed.headers.get('cache-control'), 'public, max-age=120');
  assert.deepEqual((await mcp(reader, 'tools/call', { name: 'get_feed' })).body.result.structuredContent, await feed.json());
  assert.deepEqual((await names(secret)).filter((n) => !['apply_changes', 'undo_change', 'set_logo'].includes(n)), await names(reader));

  const was = (await tool(secret, 'overview')).seats;
  const one = (await tool(reader, 'find_members')).members[0];
  const plan = { note: '去掉一人', operations: [{ op: 'member.remove', members: [one.name] }] };
  const shown = await tool(reader, 'preview_changes', plan);
  assert.match(shown.next, /只能提方案/);
  assert.match((await tool(reader, 'apply_changes', { preview_id: shown.preview_id })).error, /不能写入/);
  const mine = await tool(secret, 'preview_changes', plan);
  const done = await tool(secret, 'apply_changes', { preview_id: mine.preview_id });
  assert.equal((await tool(secret, 'overview')).seats, was - 1);
  assert.equal(app.store.listChanges({ limit: 1 }).changes[0].by, '协管1（Claude）');
  await tool(secret, 'undo_change', { id: done.change_id });
  assert.equal((await tool(secret, 'overview')).seats, was);
  assert.match((await tool(secret, 'overview_')).error, /没有这个工具/);
});

test('keys: each to their own, and gone with the helper', async () => {
  const in1 = (await api('POST', 'login', { password: 'helper-password-1' }, '')).cookie;
  const in2 = (await api('POST', 'login', { password: 'helper-password-2' }, '')).cookie;
  const { secret, keys: [key] } = (await api('POST', 'keys', { name: 'Codex', write: true }, in2)).body;
  assert.equal((await api('DELETE', `keys/${key.id}`, undefined, in1)).status, 422);
  assert.deepEqual((await api('GET', 'keys', undefined, in1)).body.keys.map((k) => k.name), ['Claude', '只读']);
  const mine = (await api('POST', 'keys', { name: '我的', write: true })).body;
  assert.deepEqual(mine.keys.map((k) => [k.holder, k.mine]), [['协管1', false], ['协管1', false], ['协管2', false], [null, true]]);
  for (const [method, path] of [['GET', 'keys'], ['POST', 'keys'], ['GET', 'account']]) assert.equal((await api(method, path, method === 'POST' ? {} : undefined, '')).status, 401);

  const second = (await helpers())[1];
  await api('DELETE', `helpers/${second.id}`);
  assert.equal((await mcp(secret, 'tools/list')).status, 401);
  const first = (await helpers())[0];
  assert.equal(first.account.username, 'alice');
  await api('DELETE', `helpers/${first.id}`);
  assert.deepEqual((await api('GET', 'keys')).body.keys.map((k) => k.name), ['我的']);
  assert.equal((await api('POST', 'login/account', {}, await blogCookie('alice'))).status, 403);
  assert.equal((await mcp(mine.secret, 'tools/list')).status, 200);
  assert.equal((await api('DELETE', `keys/${mine.keys.at(-1).id}`)).status, 200);
  assert.equal((await mcp(mine.secret, 'tools/list')).status, 401);
});

test('an agent that runs wild is slowed down', async () => {
  const { secret, keys: [key] } = (await api('POST', 'keys', { name: '快', write: false })).body;
  let last;
  for (let i = 0; i < 121; i += 1) last = await mcp(secret, 'ping');
  assert.equal(last.status, 429);
  await api('DELETE', `keys/${key.id}`);
});

test('the owner may bind one account too, and a new main password shuts it out', async () => {
  await api('POST', 'helpers', { name: '协管3', password: 'helper-password-3' });
  const [boss, carol] = [await blogCookie('boss'), await blogCookie('carol')];
  await api('POST', 'login', { password: 'helper-password-3', bind: 'carol' }, carol);
  assert.equal((await api('POST', 'login', { password: PASSWORD, bind: 'carol' }, carol)).status, 422, 'a helper does not become the owner');
  assert.equal((await api('POST', 'login', { password: PASSWORD, bind: 'boss' }, boss)).status, 200);
  assert.equal((await api('POST', 'login', { password: 'helper-password-3', bind: 'boss' }, boss)).status, 422);
  const enter = async (who) => (await api('POST', 'login/account', {}, who)).cookie;
  const me = async (cookie) => (await api('GET', 'state', undefined, cookie)).body.me;
  const in1 = await enter(boss);
  assert.deepEqual(await me(in1), { owner: true, name: null });
  assert.deepEqual(await me(await enter(carol)), { owner: false, name: '协管3' });
  assert.equal((await api('GET', 'session', undefined, boss)).body.blog.boundTo, '站长');
  assert.equal((await api('GET', 'account', undefined, in1)).body.account.username, 'boss');

  const in2 = await enter(boss);
  assert.equal((await api('DELETE', 'account', undefined, in1)).status, 200);
  assert.equal((await api('GET', 'state', undefined, in1)).status, 200);
  assert.equal((await api('GET', 'state', undefined, in2)).status, 401);
  assert.deepEqual(await me(await enter(carol)), { owner: false, name: '协管3' }, 'helpers keep theirs');

  await api('POST', 'login', { password: PASSWORD, bind: 'boss' }, boss);
  const in3 = await enter(boss);
  const mine = (await api('POST', 'keys', { name: '站长的', write: true }, in3)).body.secret;
  const theirs = (await api('POST', 'keys', { name: '协管的', write: true }, await enter(carol))).body.secret;
  assert.equal((await api('POST', 'password', { current: 'guessed-it-is', next: 'taken-over-now' }, in3)).status, 422, 'the account alone cannot change the password');
  assert.equal((await api('POST', 'password', { current: PASSWORD, next: `${PASSWORD}-2` }, in3)).status, 200);
  assert.equal((await api('GET', 'state', undefined, in3)).status, 401);
  assert.equal((await api('POST', 'login/account', {}, boss)).status, 403);
  assert.equal((await mcp(mine, 'ping')).status, 401);
  assert.equal((await mcp(theirs, 'ping')).status, 200);
  assert.deepEqual(await me(await enter(carol)), { owner: false, name: '协管3' });
});
