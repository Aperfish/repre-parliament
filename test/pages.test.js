import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { createApp } from '../server/app.js';
import { FRAME_CSP } from '../server/pages.js';

const PASSWORD = 'local-test-password';
let app; let base; let dir; let owner; let helper; let helperId; let key;
const call = async (method, path, body, headers = {}) => {
  const res = await fetch(base + path, { method, redirect: 'manual', headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, headers: res.headers, text, body: (res.headers.get('content-type') ?? '').includes('json') && text ? JSON.parse(text) : null };
};
const api = (method, path, body, who = owner) => call(method, `/api/console/${path}`, body, { Cookie: who });
const signIn = async (password) => (await call('POST', '/api/console/login', { password })).headers.get('set-cookie').split(';')[0];
const rpc = (secret, method, params) => call('POST', '/mcp', { jsonrpc: '2.0', id: 1, method, params }, { Authorization: `Bearer ${secret}` });
const ask = async (name, args = {}, secret = key) => { const { result } = (await rpc(secret, 'tools/call', { name, arguments: args })).body; return result.isError ? { error: result.content[0].text } : result.structuredContent; };
const ok = async (...a) => { const r = await ask(...a); assert.equal(r.error, undefined, r.error); return r; };
const refused = async (pattern, ...a) => assert.match((await ask(...a)).error ?? 'it went through', pattern);
const publish = async (args, secret) => ok('publish_page', { preview_id: (await ok('preview_page', args, secret)).preview_id, note: '测试' }, secret);
const frame = async (id, query = '') => (await call('GET', `/p/${id}/frame${query}`)).text;
const HTML = '<!DOCTYPE html><html lang="zh"><head><link rel="stylesheet" href="/base.css"></head><body><h1>线路</h1><script>document.title = window.tsl.data.lines.length</script></body></html>';

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'repre-pages-'));
  app = createApp({ dataDir: dir, secureCookie: false, fetch: async () => Response.json([]) });
  await new Promise((r) => { app.server.listen(0, '127.0.0.1', r); });
  base = `http://127.0.0.1:${app.server.address().port}`;
  await app.auth.setPassword(PASSWORD);
  owner = await signIn(PASSWORD);
  helperId = (await api('POST', 'helpers', { name: '小明', password: 'helper-password-1' })).body.helpers[0].id;
  helper = await signIn('helper-password-1');
});
after(async () => { app.server.closeAllConnections(); await new Promise((r) => { app.server.close(r); }); app.store.close(); rmSync(dir, { recursive: true, force: true }); });

test('only who the owner lets may put pages online', async () => {
  assert.equal((await api('GET', 'keys', undefined, helper)).body.mayPublish, false);
  assert.equal((await api('POST', 'keys', { name: 'x', publish: true }, helper)).status, 422);
  const plain = (await api('POST', 'keys', { name: '普通', write: true }, helper)).body.secret;
  const names = async (s) => (await rpc(s, 'tools/list')).body.result.tools.map((t) => t.name);
  assert.ok(!(await names(plain)).some((n) => ['preview_page', 'publish_page'].includes(n)));
  assert.ok((await names(plain)).includes('read_page'));
  await refused(/不能发布页面/, 'preview_page', { page: 'abc', name: 'x', html: 'x' }, plain);

  assert.equal((await api('PATCH', `helpers/${helperId}`, { publish: true }, helper)).status, 403, 'not by themselves');
  assert.equal((await api('PATCH', `helpers/${helperId}`, { publish: true })).body.helpers[0].publish, true);
  assert.ok(!(await names(plain)).includes('publish_page'), 'keys from before stay as they were');
  key = (await api('POST', 'keys', { name: 'Claude', publish: true }, helper)).body.secret;
  assert.ok((await names(key)).includes('publish_page'));
  await api('PATCH', `helpers/${helperId}`, { publish: false });
  await refused(/不能发布页面/, 'preview_page', { page: 'abc', name: 'x', html: 'x' });
  await api('PATCH', `helpers/${helperId}`, { publish: true });
});

test('a page is previewed, published as shown, changed in places, and taken back', async () => {
  const shown = await ok('preview_page', { page: 'traffic', name: '交通地图', description: '怎么走', html: HTML, data: { lines: ['</script><script>alert(1)'] } });
  assert.equal(shown.published, false);
  const query = `?draft=${shown.preview_id}`;
  assert.equal((await call('GET', '/p/traffic')).status, 404);
  assert.match((await call('GET', `/p/traffic${query}`)).text, /预览：交通地图/);
  assert.match(await frame('traffic', query), /<h1>线路/);
  assert.equal((await call('GET', `/p/other${query}`)).status, 404, 'a draft opens under its own address only');
  assert.doesNotMatch((await call('GET', '/')).text, /交通地图/);

  const { change_id: first } = await ok('publish_page', { preview_id: shown.preview_id, note: '第一版' });
  assert.equal((await call('GET', '/p/traffic')).status, 200);
  const live = await frame('traffic');
  assert.match(live, /^<!doctype html><meta charset="utf-8">/);
  assert.equal(live.match(/<!doctype/gi).length, 1);
  assert.doesNotMatch(live, /<\/script><script>alert/, 'data cannot break out');
  assert.match(live, /href="\/v\/[0-9a-f]{12}\/base\.css"/);
  assert.match((await call('GET', '/')).text, /"pages":\[\{"id":"traffic","name":"交通地图"\}\]/);
  await refused(/不存在或已过期/, 'publish_page', { preview_id: shown.preview_id, note: 'x' });

  await refused(/出现了 0 次/, 'preview_page', { page: 'traffic', edits: [{ old_text: '没有', new_text: '' }] });
  const two = await ok('preview_page', { page: 'traffic', edits: [{ old_text: '<h1>线路</h1>', new_text: '<h1>$& 新线路</h1>' }] });
  const three = await ok('preview_page', { page: 'traffic', from_preview: two.preview_id, edits: [{ old_text: '新线路', new_text: '最新线路' }] });
  await ok('publish_page', { preview_id: three.preview_id, note: '第二版' });
  assert.match(await frame('traffic'), /\$& 最新线路/);
  await refused(/有人改过/, 'publish_page', { preview_id: two.preview_id, note: 'x' });

  const plan = await ok('preview_changes', { note: '加线路', operations: [{ op: 'page.data', page: '交通地图', data: { lines: ['甲', '乙'] } }] });
  assert.doesNotMatch(await frame('traffic'), /甲/);
  const { change_id: third } = await ok('apply_changes', { preview_id: plan.preview_id });
  assert.match(await frame('traffic'), /"lines":\["甲","乙"\]/);
  assert.deepEqual((await ok('read_page', { page: 'traffic' })).data, { lines: ['甲', '乙'] });
  await refused(/后来又改过/, 'undo_change', { id: first });
  await ok('undo_change', { id: third });
  await ok('undo_change', { id: app.store.listChanges().changes.find((c) => c.note === '第二版').id });
  assert.match(await frame('traffic'), /<h1>线路/);
});

test('the page is shut in', async () => {
  const res = await call('GET', '/p/traffic/frame');
  const policy = res.headers.get('content-security-policy');
  assert.equal(policy, FRAME_CSP);
  assert.match(policy, /^sandbox allow-scripts /);
  assert.doesNotMatch(policy, /allow-same-origin|allow-forms|allow-top-navigation|allow-modals/);
  assert.match(policy, /default-src 'none'/);
  assert.match(policy, /connect-src 'self'(;|$)/);
  const opened = await call('GET', '/p/traffic/frame', undefined, { 'Sec-Fetch-Dest': 'document' });
  assert.deepEqual([opened.status, opened.headers.get('location')], [302, '/p/traffic']);
  // What it could ask for comes from no origin, and the console neither obeys nor lets it read.
  const state = await call('GET', '/api/console/state', undefined, { Cookie: owner, Origin: 'null' });
  assert.equal(state.headers.get('access-control-allow-origin'), null);
  assert.equal((await call('POST', '/api/console/notices', { title: 'x' }, { Cookie: owner, Origin: 'null' })).status, 403);
  assert.equal((await call('GET', '/base.css')).headers.get('access-control-allow-origin'), '*');
  assert.equal((await call('GET', '/console')).headers.get('access-control-allow-origin'), null);
});

test('limits, and a word about what will not work', async () => {
  for (const [args, why] of [[{ page: 'Bad Name', name: 'x', html: 'x' }, /页面地址/], [{ page: 'new-one', html: 'x' }, /标题不能为空/], [{ page: 'new-one', name: 'x' }, /要给出 html/],
    [{ page: 'new-one', name: 'x', html: 'x'.repeat(301 * 1024) }, /最多 300 KB/], [{ page: 'new-one', name: 'x', html: 'x', data: 'x'.repeat(201 * 1024) }, /最多 200 KB/]]) await refused(why, 'preview_page', args);
  const { warnings } = await ok('preview_page', { page: 'new-one', name: 'x', html: '<script src="https://cdn.example/x.js"></script><a href="https://fine.example/">去</a><script>localStorage.a = 1</script><form></form>' });
  assert.match(warnings.join(), /cdn\.example/);
  assert.doesNotMatch(warnings.join(), /fine\.example/);
  assert.match(warnings.join(), /localStorage.*表单/s);
});

test('what the owner takes down stays down', async () => {
  const other = (await api('POST', 'keys', { name: '另一把', publish: true }, helper)).body.secret;
  assert.equal((await api('PATCH', 'pages/traffic', { online: false }, helper)).status, 200);
  assert.equal((await call('GET', '/p/traffic')).status, 404);
  assert.equal((await call('GET', '/p/traffic/frame')).status, 404);
  assert.equal((await api('PATCH', 'pages/traffic', { online: true }, helper)).status, 200);
  const ready = await ok('preview_page', { page: 'traffic', html: '<p>抢先</p>' });
  assert.equal((await api('PATCH', 'pages/traffic', { online: false })).status, 200);
  const entry = app.store.listChanges({ limit: 1 }).changes[0];
  assert.equal(entry.ownerOnly, true);
  for (const [method, path, body] of [['PATCH', 'pages/traffic', { online: true }], ['DELETE', 'pages/traffic'], ['POST', 'changes/undo', { id: entry.id }]]) assert.equal((await api(method, path, body, helper)).status, 422, `${method} ${path}`);
  await refused(/站长下架/, 'publish_page', { preview_id: ready.preview_id, note: 'x' });
  await refused(/站长下架/, 'preview_page', { page: 'traffic', html: 'x' }, other);
  const made = app.store.listChanges().changes.find((c) => c.note === '第一版');
  await refused(/后来又改过/, 'undo_change', { id: made.id });
  assert.equal((await api('PATCH', 'pages/traffic', { online: true })).status, 200);
  assert.equal((await call('GET', '/p/traffic')).status, 200);
  assert.equal((await api('DELETE', 'pages/traffic', undefined, helper)).status, 200);
  await api('POST', 'changes/undo', { id: app.store.listChanges({ limit: 1 }).changes[0].id });
  assert.match(await frame('traffic'), /线路/, 'a deleted page comes back whole');
  assert.doesNotMatch(JSON.stringify((await api('GET', 'state')).body.state), /traffic/, 'not part of exports');
});
