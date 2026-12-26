import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { createFeed, parsePosts, parseTown, parseUpdates } from '../server/feed.js';
import { openStore } from '../server/store.js';

const TOWNS = JSON.stringify({ success: true, data: { towns: [
  { name: '『别的镇』', memberCount: 3 },
  { name: '『千年科技』', nameSegments: [{ text: '『', color: '#009cfc' }, { text: '千', color: '#25b0f7' }, { text: '年', color: 'red;}' }], memberCount: 81, memberLimit: 175, monthProsperityDegree: 7055,
    townCreatedAt: '2025-12-20T15:57:29.000Z', displayStatus: 'RECRUITING', intro: '三镇联合 ', requirements: null, contactQq: '12345', updatedAt: 'x', leader: { uuid: 'E663F031-af0c-4572-912f-77a5432aac02', name: 'Aperfish' } },
] } });
const entry = (kind, at, text) => `<li class="a"><div class="b"><span class="c">${kind}</span><time dateTime="${at}" class="d">${at.slice(11)}</time></div>\n<div class="e">\n<p class="f">${text}</p>\n</div></li>`;
const UPDATES = `<div data-updates-panel="live"><ol>${entry('优化', '2026-12-25T19:42', '甲 <a href="/x">乙</a>&amp;<!-- -->丙')}${entry('新增', '2026-12-26T03:07', '二期')}${entry('修复', '2026-12-25T20:02', '晚一点')}</ol></div><div data-updates-panel="planned">${entry('计划', '2027-01-01T00:00', '还没做')}</div>`;
const RSS = `<rss><channel><title>博客</title><item><title><![CDATA[旧文 <b>粗</b>]]></title><link>https://blog.example/a</link><description><![CDATA[ 简介 ]]></description><pubDate>Fri, 4 Dec 2026 20:33:02 GMT</pubDate></item><item><title>新文 &amp;amp; 更多</title><link>https://blog.example/b</link><description></description><pubDate>Sat, 26 Dec 2026 01:00:00 GMT</pubDate></item><item><title>坏链接</title><link>javascript:alert(1)</link><pubDate>Sat, 26 Dec 2026 01:00:00 GMT</pubDate></item></channel></rss>`;

test('the town is found by its bare name, and the contact number is left behind', () => {
  const town = parseTown(TOWNS, '千年科技');
  assert.deepEqual(town, {
    name: '千年科技', letters: [{ text: '千', color: '#25b0f7' }], status: '招新中', intro: '三镇联合', requirements: null, members: 81, limit: 175, prosperity: 7055,
    founded: '2025-12-20T15:57:29.000Z', updated: null, leader: { name: 'Aperfish', uuid: 'e663f031af0c4572912f77a5432aac02' },
  });
  assert.equal(parseTown(TOWNS, '没有的镇'), null);
  assert.throws(() => parseTown('{"success":false}', '千年科技'));
});

test('the update log becomes days with plain text, without what is only planned', () => {
  assert.deepEqual(parseUpdates(UPDATES), [
    { day: '2026-12-26', items: [{ kind: '新增', time: '03:07', text: '二期' }], total: 1 },
    { day: '2026-12-25', items: [{ kind: '修复', time: '20:02', text: '晚一点' }, { kind: '优化', time: '19:42', text: '甲 乙&丙' }], total: 2 },
  ]);
  assert.throws(() => parseUpdates('<html>维护中</html>'));
});

test('blog posts are dated as in China, and only web links are kept', () => {
  assert.deepEqual(parsePosts(RSS), [
    { day: '2026-12-26', title: '新文 & 更多', text: '', link: 'https://blog.example/b' },
    { day: '2026-12-05', title: '旧文 粗', text: '简介', link: 'https://blog.example/a' },
  ]);
});

test('old data stays up while a source is down, and a failure is not retried at once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'repre-feed-'));
  const store = openStore(dir);
  let clock = 1_000_000_000_000; let down = false; const asked = [];
  const fetch = async (url) => { asked.push(url); if (down) throw new Error('down'); return new Response(url.includes('recruitment') ? TOWNS : url.includes('rss') ? RSS : UPDATES); };
  const read = createFeed({ store, fetch, blogUrl: 'https://blog.example', now: () => clock, wait: 200 });
  const { error } = console; console.error = () => {};
  try {
    const first = await read();
    assert.deepEqual([first.town.name, first.updates.length, first.posts.length, asked.length], ['千年科技', 2, 2, 3]);
    await read();
    assert.equal(asked.length, 3, 'fresh data is not fetched again');
    down = true; clock += 2 * 3_600_000;
    assert.deepEqual(await read(), first);
    await new Promise((r) => { setTimeout(r, 20); });
    await read();
    assert.equal(asked.length, 6, 'each source was tried once more, not twice');
    down = false; clock += 10 * 60_000;
    store.updateSettings({ town: '别的镇' });
    assert.equal((await read()).town.name, '别的镇', 'another town is fetched before it is shown');
    store.updateSettings({ town: '' });
    assert.equal((await read()).town, null);
    assert.equal((await createFeed({ store, fetch, now: () => clock })()).posts, null, 'no blog, no posts');
  } finally { console.error = error; store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('notices are written in the console, shown on the page and kept in exports', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'repre-notices-'));
  const app = createApp({ dataDir: dir, secureCookie: false, fetch: async () => { throw new Error('offline'); } });
  await new Promise((resolve) => { app.server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  await app.auth.setPassword('local-test-password');
  let cookie = '';
  const api = async (method, path, body) => {
    const res = await fetch(`${base}/api/console/${path}`, { method, headers: { Cookie: cookie, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
    cookie ||= res.headers.get('set-cookie')?.split(';')[0] ?? '';
    return { status: res.status, body: await res.json() };
  };
  const { error } = console; console.error = () => {};
  try {
    assert.equal((await api('POST', 'notices', { day: '2026-12-26', title: 'x' })).status, 401);
    await api('POST', 'login', { password: 'local-test-password' });
    for (const bad of [{ day: '2026-13-40', title: 'x' }, { day: '2026-12-26', title: ' ' }, { day: '2026-12-26', title: 'x', link: 'javascript:alert(1)' }]) assert.equal((await api('POST', 'notices', bad)).status, 422);
    const { id } = (await api('POST', 'notices', { day: '2026-12-25', title: '开会 </script><b>', body: '一\n二' })).body;
    let r = await api('POST', 'notices', { day: '2026-12-26', title: '新' });
    assert.deepEqual(r.body.state.notices.map((n) => n.title), ['新', '开会 </script><b>']);
    r = await api('PATCH', `notices/${id}`, { title: '改过', link: 'https://zenoxs.cn/' });
    assert.deepEqual(r.body.state.notices[1], { id, day: '2026-12-25', title: '改过', body: '一\n二', link: 'https://zenoxs.cn/' });
    const { state } = r.body;
    r = await api('DELETE', `notices/${id}`);
    assert.equal(r.body.removed.title, '改过');
    assert.equal(r.body.state.notices.length, 1);
    assert.deepEqual((await api('PUT', 'import', state)).body.state, state);
    const { notices, ...older } = state;
    delete older.settings.town;
    assert.deepEqual((await api('PUT', 'import', older)).body.state, { ...state, settings: { ...state.settings, town: '千年科技' } }, 'an older file leaves notices alone');
    assert.ok((await (await fetch(base)).text()).includes('"改过"'));
    const feed = await fetch(`${base}/api/feed`);
    assert.deepEqual([feed.status, await feed.json()], [200, { town: null, updates: null, posts: null }]);
  } finally {
    console.error = error;
    app.server.closeAllConnections();
    await new Promise((resolve) => { app.server.close(resolve); });
    app.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
