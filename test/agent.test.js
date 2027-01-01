import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { after, before } from 'node:test';
import { createApp } from '../server/app.js';

const PASSWORD = 'local-test-password';
const KNOWN = { newbie_1: { name: 'Newbie_1', id: 'a'.repeat(32) }, claimant: { name: 'Claimant', id: 'b'.repeat(32) } };
const fakeFetch = async (url, options = {}) => (String(url).includes('mojang')
  ? Response.json(JSON.parse(options.body).map((n) => KNOWN[n.toLowerCase()]).filter(Boolean)) : new Response('', { status: 404 }));

let app; let base; let dir; let owner; let helper; let secret;
const call = async (method, path, body, headers = {}) => {
  const res = await fetch(base + path, { method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: (res.headers.get('content-type') ?? '').includes('json') ? await res.json() : await res.text(), headers: res.headers };
};
const api = (method, path, body, who = owner) => call(method, `/api/console/${path}`, body, { Cookie: who });
const signIn = async (password) => (await call('POST', '/api/console/login', { password })).headers.get('set-cookie').split(';')[0];
const ask = async (tool, args = {}, caller = { key: 'key-1', name: '小明的 Claude' }) => {
  const { status, body } = await call('POST', '/api/agent/call', { tool, args, caller }, { Authorization: `Bearer ${secret}` });
  assert.equal(status, 200, JSON.stringify(body));
  return body;
};
const ok = async (...args) => { const { result, error } = await ask(...args); assert.equal(error, undefined, error?.message); return result; };
const refused = async (pattern, ...args) => { const { error } = await ask(...args); assert.match(error?.message ?? 'it went through', pattern); };
const preview = (operations, caller) => ok('preview_changes', { note: '测试', operations }, caller);
const apply = async (operations, caller) => ok('apply_changes', { preview_id: (await preview(operations, caller)).preview_id }, caller);
/** Everything an edit can touch, in order, as it stands. */
const everything = () => JSON.stringify([app.store.full(), app.store.getAutoApprove(), app.store.db.prepare('SELECT * FROM claims ORDER BY id').all(), app.store.db.prepare('SELECT * FROM machine_requests ORDER BY id').all(), app.store.db.prepare('SELECT uuid, name FROM former_names ORDER BY uuid, name').all()]);
const newest = () => app.store.listChanges({ limit: 1 }).changes[0];
const factionOf = (name) => app.store.state().factions.find((f) => f.members.some((m) => m.name === name))?.name;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'repre-agent-'));
  app = createApp({ dataDir: dir, secureCookie: false, fetch: fakeFetch });
  await new Promise((resolve) => { app.server.listen(0, '127.0.0.1', resolve); });
  base = `http://127.0.0.1:${app.server.address().port}`;
  await app.auth.setPassword(PASSWORD);
  owner = await signIn(PASSWORD);
  await api('POST', 'helpers', { name: '小红', password: 'helper-password-1' });
  helper = await signIn('helper-password-1');
});
after(async () => {
  app.server.closeAllConnections();
  await new Promise((resolve) => { app.server.close(resolve); });
  app.store.close();
  rmSync(dir, { recursive: true, force: true });
});

test('only Halo, with the secret and from inside, may ask', async () => {
  const tools = (headers) => call('GET', '/api/agent/tools', undefined, headers);
  assert.equal((await tools({})).status, 401, 'not linked yet');
  assert.equal((await api('POST', 'agent', {}, helper)).status, 403);
  const first = (await api('POST', 'agent', {})).body.secret;
  secret = (await api('POST', 'agent', {})).body.secret;
  assert.equal((await tools({ Authorization: `Bearer ${first}` })).status, 401, 'a new secret replaces the old one');
  assert.equal((await tools({ Authorization: `Bearer ${secret}`, 'X-Real-IP': '203.0.113.5' })).status, 404, 'the reverse proxy brings nobody here');
  const { status, body } = await tools({ Authorization: `Bearer ${secret}` });
  assert.equal(status, 200);
  for (const t of body.tools) {
    assert.match(t.name, /^[a-z][a-z0-9_]*$/);
    assert.equal(t.inputSchema.type, 'object');
    assert.ok(t.title && t.description && t.category);
  }
  assert.deepEqual(body.tools.filter((t) => !t.annotations.readOnly).map((t) => t.name), ['apply_changes', 'undo_change', 'set_logo', 'publish_page']);
  const link = (await api('GET', 'agent')).body;
  assert.ok(link.link.lastAt);
  assert.doesNotMatch(JSON.stringify(link), /hash|tsl_/);
  assert.doesNotMatch(JSON.stringify((await api('GET', 'state')).body), new RegExp(secret));
});

test('a preview writes nothing, and applying it writes what it showed', async () => {
  const was = everything();
  const shown = await preview([
    { op: 'faction.add', name: '新派', color: '#123456' },
    { op: 'member.add', faction: '新派', names: ['newbie_1', 'OfflineGuy'] },
    { op: 'member.update', member: 'Newbie_1', title: '书记' },
  ]);
  assert.equal(everything(), was);
  assert.equal(shown.written, false);
  assert.match(shown.warnings.join(), /OfflineGuy/);
  assert.doesNotMatch(shown.warnings.join(), /Newbie/i);
  assert.deepEqual(shown.changes.map((l) => [l.verb, l.what, l.name]), [['add', '派系', '新派'], ['add', '成员', 'Newbie_1'], ['add', '成员', 'OfflineGuy']]);
  assert.ok(shown.changes[1].fields.some((f) => f.label === '派系' && f.to === '新派'));

  const done = await ok('apply_changes', { preview_id: shown.preview_id });
  const added = app.store.state().factions.find((f) => f.name === '新派').members;
  assert.deepEqual(added.map((m) => [m.name, m.uuid, m.title]), [['Newbie_1', 'a'.repeat(32), '书记'], ['OfflineGuy', null, '']]);
  await refused(/不存在或已过期/, 'apply_changes', { preview_id: shown.preview_id });
  const entry = newest();
  assert.deepEqual([entry.id, entry.via, entry.by, entry.note], [done.change_id, 'agent', '小明的 Claude', '测试']);

  await ok('undo_change', { id: done.change_id });
  assert.equal(everything(), was);
  await refused(/已经撤销过/, 'undo_change', { id: done.change_id });
  const redo = await ok('undo_change', { id: newest().id });
  assert.equal(app.store.state().factions.at(-1).members.length, 2, 'undoing the undo');
  await ok('undo_change', { id: done.change_id });
  assert.equal(everything(), was);
  assert.ok(redo.change_id > done.change_id);
});

test('one mistake stops the whole batch, and says which', async () => {
  const was = everything();
  const some = app.store.state().factions[0].members[0].name;
  for (const [bad, why] of [
    [{ op: 'member.remove', members: ['nobody_here'] }, /第 2 项（member\.remove）：找不到成员“nobody_here”/],
    [{ op: 'member.update', member: some, colour: 'red' }, /没有“colour”这一项/],
    [{ op: 'member.update', member: some, title: { a: 1 } }, /“title”的格式不对/],
    [{ op: 'member.move', members: [some] }, /缺少“faction”/],
    [{ op: 'faction.remove', faction: app.store.state().factions[0].id }, /还有成员/],
    [{ op: 'settings.update', passwordHash: 'x' }, /没有“passwordHash”/],
    [{ op: 'constructor' }, /没有叫“constructor”/],
    [{ op: 'machine.add', name: '没有位置' }, /至少要有一个/],
  ]) await refused(why, 'preview_changes', { note: '测试', operations: [{ op: 'member.update', member: some, title: '先改这个' }, bad] });
  await refused(/note/, 'preview_changes', { operations: [{ op: 'member.update', member: some, title: 'x' }] });
  await refused(/不会改变任何内容/, 'preview_changes', { note: '测试', operations: [{ op: 'member.update', member: some, name: some }] });
  assert.equal(everything(), was);
  assert.equal(app.store.db.isTransaction, false);
});

test('a preview does not overwrite what somebody changed since', async () => {
  const [a, b] = app.store.state().factions[0].members;
  const shown = await preview([{ op: 'member.update', member: a.name, title: '甲' }, { op: 'member.update', member: b.name, title: '乙' }]);
  await api('PATCH', `members/${a.id}`, { title: '人改的' });
  const was = everything();
  await refused(/“.+”后来又改过/, 'apply_changes', { preview_id: shown.preview_id });
  assert.equal(everything(), was, 'the other half is not written either');

  // Somebody else's seat shifting is no reason to refuse.
  const next = await preview([{ op: 'member.update', member: b.name, title: '乙' }]);
  await api('POST', 'members/move', { ids: [a.id], factionId: app.store.state().factions[1].id });
  const { change_id: id } = await ok('apply_changes', { preview_id: next.preview_id });
  await api('PATCH', `members/${b.id}`, { title: '又改' });
  await refused(/后来又改过/, 'undo_change', { id });
});

test('a key only reaches its own previews and changes', async () => {
  const other = { key: 'key-2', name: '别人' };
  const [a] = app.store.state().factions[0].members;
  const shown = await preview([{ op: 'member.update', member: a.id, bio: '甲的' }]);
  await refused(/不存在或已过期/, 'apply_changes', { preview_id: shown.preview_id }, other);
  const { change_id: id } = await ok('apply_changes', { preview_id: shown.preview_id });
  await refused(/不是用这把密钥改的/, 'undo_change', { id }, other);
  await api('PATCH', `members/${a.id}`, { title: '站长改的' });
  await refused(/不是用这把密钥改的/, 'undo_change', { id: newest().id });
  assert.equal((await api('POST', 'changes/undo', { id }, helper)).status, 200, 'editors may take back what agents did');
  assert.equal(newest().by, '小红');
});

test('every kind of edit can be taken back, one by one', async () => {
  const store = app.store;
  const now = Date.now();
  store.db.exec(`INSERT INTO accounts VALUES ('visitor', '访客', NULL, 1, ${now}), ('second', '访客二', NULL, 1, ${now}), ('third', '访客三', NULL, 1, ${now})`);
  const addClaim = store.db.prepare("INSERT INTO claims (id, username, name, uuid, member_id, status, created_at) VALUES (?, ?, ?, NULL, ?, 'pending', ?)");
  const [f1, f2, f3] = store.state().factions;
  const [m1, m2, m3] = f1.members;
  addClaim.run('c1', 'visitor', m1.name, m1.id, now);
  addClaim.run('c2', 'second', m1.name, m1.id, now);
  addClaim.run('c3', 'third', 'claimant', null, now);
  store.db.prepare("INSERT INTO machine_requests (id, username, data, status, created_at) VALUES ('r1', 'visitor', ?, 'pending', ?)").run(JSON.stringify({ name: '访客的机器', items: ['沙子'], phomeId: null, zoneId: null, place: { world: 'world', x: 1, y: 2, z: 3 }, status: 'on', guide: '', builder: '' }), now);

  const place = { world: 'world_nether', x: -5, y: 64, z: 9 };
  const batches = [
    [{ op: 'phome.add', name: '工业区', place }, { op: 'zone.add', name: '一号区', phome: '工业区', faction: f1.name }, { op: 'machine.add', name: '铁场', zone: '一号区', items: ['铁锭'], place }],
    [{ op: 'machine.update', machine: '铁场', zone: null, phome: '工业区', place: null, status: 'repair' }],
    [{ op: 'zone.update', zone: '一号区', name: '二号区', faction: null, guide: '说明' }, { op: 'phome.update', phome: '工业区', name: '老工业区', note: '旧' }],
    [{ op: 'member.update', member: m1.name, name: 'swap_tmp' }, { op: 'member.update', member: m2.name, name: m1.name }, { op: 'member.update', member: 'swap_tmp', name: m2.name }],
    [{ op: 'member.order', faction: f1.name, members: [m3.name] }],
    [{ op: 'member.move', members: [m3.name, f2.members[0].name], faction: f3.name }],
    [{ op: 'member.remove', members: f2.members.slice(1).map((m) => m.name) }],
    [{ op: 'faction.update', faction: f3.name, name: '改了名', color: '#abcdef', index: 0 }],
    [{ op: 'notice.add', title: '通知', body: '正文' }, { op: 'notice.update', notice: '通知', link: 'https://example.com/' }],
    [{ op: 'notice.remove', notice: '通知' }],
    [{ op: 'settings.update', title: '新标题', minRows: 3 }],
    [{ op: 'claim.approve', claim: 'c1' }],
    [{ op: 'claim.revoke', claim: 'c1', reason: '冒认' }],
    [{ op: 'claim.approve', claim: 'c3', faction: f1.name }],
    [{ op: 'request.approve', request: 'r1', builder: '访客' }],
    [{ op: 'machine.remove', machine: '铁场' }, { op: 'zone.remove', zone: '二号区' }, { op: 'phome.remove', phome: '老工业区' }],
  ];
  const states = [everything()];
  const ids = [];
  for (const batch of batches) {
    ids.push((await apply(batch)).change_id);
    states.push(everything());
    assert.notEqual(states.at(-1), states.at(-2), JSON.stringify(batch));
    assert.ok(newest().summary, JSON.stringify(batch));
  }
  assert.equal(store.db.prepare("SELECT status FROM claims WHERE id = 'c2'").get().status, 'rejected');
  assert.equal(factionOf('Claimant'), f1.name);
  // Backwards all the way, then forwards again by undoing the undos, then back.
  const back = async () => {
    const undos = [];
    for (let i = ids.length - 1; i >= 0; i -= 1) {
      undos[i] = (await ok('undo_change', { id: ids[i] })).change_id;
      assert.deepEqual(sorted(everything()), sorted(states[i]), `undoing ${JSON.stringify(batches[i])}`);
    }
    return undos;
  };
  const undos = await back();
  for (const [i, id] of undos.entries()) { await ok('undo_change', { id }); assert.deepEqual(sorted(everything()), sorted(states[i + 1]), `again ${JSON.stringify(batches[i])}`); }
  await back();
  assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), []);
});
/** Machines, teleports and notices of one day come back at the end of their list; all else keeps its place. */
const sorted = (text) => {
  const [full, ...rest] = JSON.parse(text);
  for (const kind of ['machines', 'zones', 'phomes', 'notices']) full[kind].sort((a, b) => (a.id < b.id ? -1 : 1));
  return [full, ...rest];
};

test('the console keeps a record too, and imports are the owner’s to take back', async () => {
  const was = everything();
  const { state } = (await api('GET', 'state')).body;
  state.factions[0].members.pop();
  assert.equal((await api('PUT', 'import', state)).status, 200);
  const entry = newest();
  assert.deepEqual([entry.via, entry.by, entry.ownerOnly], ['console', null, true]);
  assert.equal((await api('POST', 'changes/undo', { id: entry.id }, helper)).status, 422);
  await refused(/不是用这把密钥改的/, 'undo_change', { id: entry.id });
  assert.equal((await api('POST', 'changes/undo', { id: entry.id })).status, 200);
  assert.deepEqual(sorted(everything()), sorted(was));

  await api('PATCH', 'claims', { auto: false }, helper);
  assert.match(newest().summary, /认领自动批准/);
  await api('POST', 'changes/undo', { id: newest().id });
  assert.equal(app.store.getAutoApprove(), true);

  const list = (await api('GET', 'changes')).body;
  assert.equal(list.changes.length, 40);
  assert.equal(list.more, true);
  const older = (await api('GET', `changes?before=${list.changes.at(-1).id}`)).body;
  assert.ok(older.changes[0].id < list.changes.at(-1).id);
  const { change } = (await api('GET', `changes?id=${entry.id}`)).body;
  assert.ok(change.lines.length);
  assert.doesNotMatch(JSON.stringify([list, change]), /"rows"|by_key|key-1/);
  assert.equal((await call('GET', '/api/console/changes')).status, 401);
  assert.doesNotMatch(JSON.stringify([state, await call('GET', '/api/parliament')]), /小明的 Claude/, 'neither exported nor public');
  for (const file of readdirSync(join(dir, 'backups'))) assert.doesNotMatch(readFileSync(join(dir, 'backups', file), 'utf8'), /小明的 Claude/);
});

test('logos', async () => {
  const [f] = app.store.state().factions;
  await refused(/PNG、WebP 或 SVG/, 'set_logo', { faction: f.name, svg: '<html>' });
  const { change_id: id } = await ok('set_logo', { faction: f.name, svg: '<svg xmlns="http://www.w3.org/2000/svg"/>' });
  const { logo } = app.store.state().factions[0];
  assert.notEqual(logo, f.logo);
  assert.equal((await call('GET', `/logo/${logo}`)).status, 200);
  await ok('undo_change', { id });
  assert.equal(app.store.state().factions[0].logo, f.logo);
});

test('reading', async () => {
  const all = app.store.state();
  const overview = await ok('overview');
  assert.equal(overview.seats, all.factions.reduce((n, f) => n + f.members.length, 0));
  const one = all.factions[1].members[0];
  const found = await ok('find_members', { query: one.name.toUpperCase(), faction: all.factions[1].name });
  assert.ok(found.members.some((m) => m.id === one.id && m.faction === all.factions[1].name));
  assert.equal((await ok('find_members')).count, overview.seats);
  assert.ok((await ok('find_members', { missing: 'uuid' })).members.every((m) => !m.uuid));
  assert.deepEqual((await ok('lookup_players', { names: ['NEWBIE_1', 'nobody'] })), { players: [{ name: 'Newbie_1', uuid: 'a'.repeat(32) }], missing: ['nobody'] });
  const odd = await preview([{ op: 'machine.add', name: '粘液场', items: ['粘液', '铁锭'], place: { world: 'world', x: 0, y: 0, z: 0 } }]);
  assert.match(odd.warnings.join(), /“粘液”不是游戏里的物品名.*黏液球/);
  await apply([{ op: 'machine.add', name: '沙场', items: ['沙子'], place: { world: 'world', x: 0, y: 0, z: 0 } }]);
  assert.deepEqual((await ok('find_machines', { item: '沙子' })).machines.map((m) => m.name), ['沙场']);
  assert.ok((await ok('list_changes')).changes.length);
  assert.ok((await ok('list_changes', { id: newest().id })).change.lines.length);
  assert.ok((await ok('list_review')).approved_claims);
  await refused(/没有这个工具/, 'toString');
  await api('DELETE', 'agent');
  assert.equal((await call('GET', '/api/agent/tools', undefined, { Authorization: `Bearer ${secret}` })).status, 401);
});
