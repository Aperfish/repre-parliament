import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createApp } from '../server/app.js';
import { createFeed, parseCommunity, parsePolicies, parseTown, parseUpdates, readCommunity } from '../server/feed.js';
import { openStore } from '../server/store.js';

const TOWNS = JSON.stringify({ success: true, data: { towns: [
  { name: '『别的镇』', memberCount: 3 },
  { name: '『千年科技』', nameSegments: [{ text: '『', color: '#009cfc' }, { text: '千', color: '#25b0f7' }, { text: '年', color: 'red;}' }], memberCount: 81, memberLimit: 175, monthProsperityDegree: 7055,
    townCreatedAt: '2025-12-20T15:57:29.000Z', displayStatus: 'RECRUITING', intro: '三镇联合 ', requirements: null, contactQq: '12345', updatedAt: 'x', leader: { uuid: 'E663F031-af0c-4572-912f-77a5432aac02', name: 'Aperfish' } },
] } });
const entry = (kind, at, text) => `<li class="a"><div class="b"><span class="c">${kind}</span><time dateTime="${at}" class="d">${at.slice(11)}</time></div>\n<div class="e">\n<p class="f">${text}</p>\n</div></li>`;
const UPDATES = `<div data-updates-panel="live"><ol>${entry('优化', '2026-12-25T19:42', '甲 <a href="/x">乙</a>&amp;<!-- -->丙')}${entry('新增', '2026-12-26T03:07', '二期')}${entry('修复', '2026-12-25T20:02', '晚一点')}</ol></div><div data-updates-panel="planned">${entry('计划', '2027-01-01T00:00', '还没做')}</div>`;
const BLOG = `<div id="privacyContent"\n  style="display:none;">隐私协议\n1. 收集 &amp; 使用\n\n联系：<a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="42232200212c">[email&#160;protected]</a></div><div id="termsContent">服务条款<script>x</script></div>`;
const AT = (minute) => new Date(Date.UTC(2026, 11, 26, 0, minute)).toISOString();
const APERFISH = 'e663f031-af0c-4572-912f-77a5432aac02';
const post = (id, minute, { uuid = APERFISH, name = 'Aperfish', ...rest } = {}) => ({ id: String(id), kind: 'moment', visibility: 'public', status: 'published', title: null, content: `第${id}条`, publishedAt: AT(minute), bumpedAt: AT(minute), author: { mcUuid: uuid, mcName: name, nickname: '昵称' }, media: [], likeCount: 1, commentCount: 0, ...rest });
/** The community as its API hands it out: latest activity first, `size` posts at a time. */
const community = (posts, size = 2) => (url) => {
  const from = Number(new URL(url).searchParams.get('cursor') ?? 0);
  const sorted = [...posts].sort((a, b) => (a.bumpedAt < b.bumpedAt ? 1 : -1));
  return JSON.stringify({ success: true, data: { posts: sorted.slice(from, from + size), pinned: [], nextCursor: from + size < sorted.length ? String(from + size) : null } });
};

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

test('the policies of the blog become lines, with addresses still scrambled', () => {
  assert.deepEqual(parsePolicies(BLOG), { privacy: ['隐私协议', '1. 收集 & 使用', '联系：{mail:42232200212c}'], terms: ['服务条款x'] });
  assert.throws(() => parsePolicies('<html>维护中</html>'));
});

test('community posts keep words and pictures of the official site, and nothing that is not public', () => {
  const { posts, next } = parseCommunity(JSON.stringify({ data: { nextCursor: 'abc', posts: [
    post(1, 5, { content: ' **一**\r\n\r\n[二](https://x.example/) ', media: [{ url: '/uploads/a/1.webp', width: 1920, height: 1080 }, { url: 'https://evil.example/2.webp' }, { url: '/uploads/../3.webp' }, { url: '/uploads/4.svg' }] }),
    post(2, 4, { visibility: 'staff_only' }), post(3, 3, { status: 'hidden' }), post('4/../x', 2), post(5, 1, { author: null, content: '' }),
  ] } }));
  assert.equal(next, 'abc');
  assert.deepEqual(posts.map((p) => p.id), ['1', '5']);
  assert.deepEqual(posts[0], { id: '1', at: AT(5), bumped: AT(5), uuid: APERFISH.replace(/-/g, ''), name: 'Aperfish', title: null, text: '一\n二', photos: [{ src: '/uploads/a/1.webp', width: 1920, height: 1080 }], count: 1, likes: 1, comments: 0 });
  assert.deepEqual([posts[1].uuid, posts[1].name, posts[1].text], [null, null, null]);
  assert.throws(() => parseCommunity('{"success":false}'));
});

test('the community is read whole once, then only as far as it is new', async () => {
  const members = [{ uuid: APERFISH.replace(/-/g, ''), name: '改名以后' }, { uuid: null, name: 'NoUuid' }];
  const stranger = { uuid: '00000000-0000-4000-8000-000000000001', name: 'Stranger' };
  let all = [post(1, 1), post(2, 2, stranger), post(3, 3, { uuid: null, name: 'nouuid' }), post(4, 4), post(5, 5, stranger), post(6, 6)];
  let asked = 0; let now = 1e12; let known;
  const read = async (who = members) => { asked = 0; known = await readCommunity({ get: async (url) => { asked += 1; return community(all)(url); }, members: who, known, now, pause: 0 }); return known.posts.map((p) => p.id); };
  assert.deepEqual([await read(), asked], [['6', '4', '3', '1'], 3]);
  now += 60_000;
  assert.deepEqual([await read(), asked], [['6', '4', '3', '1'], 1], 'nothing new costs one request');
  all = [...all.filter((p) => p.id !== '6' && p.id !== '1'), post(7, 7), post(8, 8, stranger), post(9, 9, stranger)];
  assert.deepEqual([await read(), asked], [['7', '4', '3', '1'], 2], 'a post taken down is noticed as far as was read');
  all.find((p) => p.id === '3').bumpedAt = AT(10);
  assert.deepEqual([await read(), asked], [['7', '4', '3', '1'], 1], 'one that was moved up stays in its place and appears once');
  now += 24 * 3_600_000;
  assert.deepEqual([await read(), asked], [['7', '4', '3'], 4], 'the daily whole read drops the rest');
  assert.deepEqual([await read([...members, { uuid: stranger.uuid.replace(/-/g, ''), name: 'Stranger' }]), asked], [['9', '8', '7', '5', '4', '3', '2'], 4], 'a new member brings their older posts');
});

test('old data stays up while a source is down, and a failure is not retried at once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'repre-feed-'));
  const store = openStore(dir);
  let clock = 1_000_000_000_000; let down = false; const asked = [];
  const fetch = async (url) => { asked.push(url); if (down) throw new Error('down'); return new Response(url.includes('asatorina') ? BLOG : url.includes('recruitment') ? TOWNS : url.includes('community') ? community([post(8, 961), post(9, 5, { uuid: null, name: 'nobody' })], 30)(url) : UPDATES); };
  const { read } = createFeed({ store, fetch, now: () => clock, wait: 200 });
  const aperfish = store.state().factions.flatMap((f) => f.members).find((m) => m.name === 'Aperfish');
  const { error } = console; console.error = () => {};
  try {
    const first = await read();
    assert.deepEqual([first.town.name, first.updates.length, asked.length], ['千年科技', 2, 4]);
    assert.equal(first.policies.terms[0], '服务条款x');
    assert.deepEqual(first.community, [{ id: '8', at: AT(961), day: '2026-12-27', name: 'Aperfish', member: aperfish.id, title: null, text: '第8条', photos: [], count: 0, likes: 1, comments: 0, link: 'https://zenoxs.cn/community/8' }], 'dated as in China, without the UUID');
    await read();
    assert.equal(asked.length, 4, 'fresh data is not fetched again');
    down = true; clock += 2 * 3_600_000;
    assert.deepEqual(await read(), first);
    await new Promise((r) => { setTimeout(r, 20); });
    await read();
    assert.equal(asked.length, 7, 'each source that is due was tried once more, not twice');
    down = false; clock += 10 * 60_000;
    store.updateSettings({ town: '别的镇' });
    assert.equal((await read()).town.name, '别的镇', 'another town is fetched before it is shown');
    store.updateSettings({ town: '' });
    assert.equal((await read()).town, null);
    store.removeMember(aperfish.id);
    assert.deepEqual((await read()).community, [], 'who has no seat any more is not shown');
  } finally { console.error = error; store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test('a visitor can have the news read again, at most once a minute for all of them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'repre-refresh-'));
  const store = openStore(dir);
  let clock = 1_000_000_000_000; let posts = [post(1, 1)]; let asked = []; let answer = () => {};
  const fetch = async (url) => { asked.push(new URL(url).pathname); await answer(url); return new Response(url.includes('asatorina') ? BLOG : url.includes('recruitment') ? TOWNS : url.includes('community') ? community(posts, 30)(url) : UPDATES); };
  const { read, refresh } = createFeed({ store, fetch, now: () => clock, wait: 40 });
  const ids = (data) => data.community.map((p) => p.id);
  const { error } = console; console.error = () => {};
  try {
    await read();
    posts = [post(2, 2), ...posts]; asked = [];
    clock += 59_000;
    assert.deepEqual([ids(await refresh()), asked], [['1'], []], 'what was just read is given as it is');
    clock += 1000;
    const both = await Promise.all([refresh(), refresh()]);
    assert.deepEqual([both.map(ids), both[0].stale, asked.sort()], [[['2', '1'], ['2', '1']], [], ['/api/community/posts', '/updates']], 'two at once share one round, and only the news is read');
    assert.equal(both[0].town.name, '千年科技');

    clock += 60_000; asked = []; posts = [post(3, 3), ...posts];
    answer = (url) => { if (url.includes('community')) throw new Error('down'); };
    const failed = await refresh();
    assert.deepEqual([ids(failed), failed.stale], [['2', '1'], ['community']], 'the old stays, and it is said that it is old');
    clock += 1000; asked = [];
    assert.deepEqual([(await refresh()).stale, asked], [['community'], []], 'a failure is not repeated by clicking');

    clock += 60_000;
    let release; answer = (url) => url.includes('community') && new Promise((resolve) => { release = resolve; });
    assert.deepEqual((await refresh()).stale, ['community'], 'a slow answer is not waited for without end');
    release();
    await new Promise((r) => { setTimeout(r, 20); });
    const late = await refresh();
    assert.deepEqual([ids(late), late.stale], [['3', '2', '1'], []], 'it is there for the next one');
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
    const page = await fetch(base);
    assert.ok((await page.text()).includes('"改过"'));
    const pictures = async (path) => (await fetch(base + path)).headers.get('content-security-policy').match(/img-src [^;]*/)[0].includes('https://zenoxs.cn');
    assert.deepEqual([await pictures('/'), await pictures('/console')], [true, false], "pictures from the official site are for the public page only");
    const feed = await fetch(`${base}/api/feed`);
    assert.deepEqual([feed.status, await feed.json()], [200, { town: null, updates: null, community: null, policies: null }]);
    const again = await fetch(`${base}/api/feed`, { method: 'POST' });
    const news = await again.json();
    assert.deepEqual([again.status, again.headers.get('cache-control'), news.notices.map((n) => n.title), news.stale], [200, 'no-store', ['新', '改过'], ['updates', 'community']], 'a refresh brings the notices too');
    assert.equal((await fetch(`${base}/api/feed`, { method: 'PUT' })).status, 405);
  } finally {
    console.error = error;
    app.server.closeAllConnections();
    await new Promise((resolve) => { app.server.close(resolve); });
    app.store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
