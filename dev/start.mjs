// The whole site on this computer, with made-up data and a stand-in for the blog: npm run dev
// Nothing here knows the real site. Delete data-dev/ to begin anew.
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createApp } from '../server/app.js';
import { createFakeBlog } from './fake-blog.js';

const PORT = Number(process.env.PORT ?? 8300);
const BLOG = PORT + 1;
const OWNER = 'owner-local-1';
const HELPER = 'helper-local-1';
const site = `http://localhost:${PORT}`;
const dataDir = fileURLToPath(new URL('../data-dev', import.meta.url));
const isNew = !existsSync(dataDir);

const blog = createFakeBlog({ site });
for (const name of ['alice', 'bob']) blog.addUser(name, { displayName: `${name} 同学`, avatar: '/upload/avatar.svg' });
const { server, store, auth } = createApp({
  dataDir, production: false, secureCookie: false,
  accounts: { publicUrl: site, haloUrl: `http://localhost:${BLOG}`, blogUrls: [`http://localhost:${BLOG}`] },
});

if (isNew) {
  await auth.setPassword(OWNER);
  await auth.addHelper('小明', HELPER);
  const at = (x, z, world = 'world', y = 64) => ({ world, x, y, z });
  const [home, works, nether] = [['主城', at(120, -80), '示例数据'], ['工业区', at(-20700, 11750), ''], ['下界枢纽', at(15, -10, 'world_nether', 100), '']].map(([name, place, note]) => store.addPhome({ name, place, note }));
  const zoneId = store.addZone({ name: '安芸工业区', phomeId: works, factionId: store.state().factions[2].id, guide: '示例区域' });
  for (const m of [
    { name: '刷铁机', items: ['铁锭', '虞美人'], zoneId, place: at(-20650, 11800), guide: '站到挂机位就会开始。', builder: '示例' },
    { name: '刷沙机', items: ['沙子'], zoneId, place: at(-20800, 11700), status: 'repair' },
    { name: '甘蔗农场', items: ['甘蔗', '糖'], phomeId: home, place: at(300, -200) },
    { name: '猪人塔', items: ['金锭', '金粒', '经验'], phomeId: nether, place: at(200, 90, 'world_nether', 120) },
    { name: '交易所', items: ['绿宝石'], phomeId: home, status: 'off' },
  ]) store.addMachine(m);
  store.addNotice({ day: new Date().toLocaleDateString('sv'), title: '示例公告', body: '这是本地预览用的假数据。', link: '' });
  const now = Date.now();
  const [member] = store.state().factions[0].members;
  for (const name of ['alice', 'bob']) store.db.prepare('INSERT INTO accounts VALUES (?, ?, NULL, 1, ?)').run(name, `${name} 同学`, now);
  store.db.prepare("INSERT INTO claims (id, username, name, uuid, member_id, status, created_at) VALUES ('demo', 'bob', ?, ?, ?, 'pending', ?)").run(member.name, member.uuid, member.id, now);
  store.db.prepare("INSERT INTO machine_requests (id, username, data, status, created_at) VALUES ('demo', 'bob', ?, 'pending', ?)")
    .run(JSON.stringify({ name: '竹子农场', items: ['竹子'], phomeId: home, zoneId: null, place: null, status: 'on', guide: '', builder: 'bob' }), now);
}

blog.server.listen(BLOG, '127.0.0.1');
server.listen(PORT, '127.0.0.1', () => console.log(`
前台    ${site}/
机器页  ${site}/machines
管理台  ${site}/console   站长密码 ${OWNER}，协管密码 ${HELPER}
MCP     ${site}/mcp   密钥在管理台里建
假博客  http://localhost:${BLOG}   用 alice 或 bob 登录，没有密码

public/ 里的改动刷新就能看到，server/ 里的会自动重启，新增文件要重新运行。按 Ctrl C 停止。
`));
