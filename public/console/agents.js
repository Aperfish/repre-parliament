// The keys people give their agents, and the blog account a helper signs in with.
import { el } from '../common.js';
import { desk, request } from './desk.js';
import { attempt, button, closeDialog, field, openDialog, toast } from './ui.js';

const day = (at) => new Date(at).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
const endpoint = () => `${location.origin}/mcp`;
const copy = (text) => navigator.clipboard.writeText(text).then(() => toast('已复制'), () => toast('没能复制，请选中后手动复制', { bad: true }));

/** Once, right after the key is made: it cannot be looked up later. */
function showKey(name, secret) {
  const ways = [
    ['Claude Code，在终端运行', `claude mcp add --transport http tsl ${endpoint()} --header "Authorization: Bearer ${secret}"`],
    ['Codex，加到 ~/.codex/config.toml', `[mcp_servers.tsl]\nurl = "${endpoint()}"\nhttp_headers = { Authorization = "Bearer ${secret}" }`],
    ['Cursor 等用 JSON 配置的客户端', JSON.stringify({ mcpServers: { tsl: { type: 'http', url: endpoint(), headers: { Authorization: `Bearer ${secret}` } } } }, null, 2)],
  ];
  openDialog(`“${name}”的密钥`, [
    el('p.note', { text: '只显示这一次，关掉后看不到原文。选你用的客户端，复制过去就能连上。不要发给别人，也不要写进公开的仓库。' }),
    ...ways.map(([label, text]) => {
      const box = el('textarea.code', { readonly: true, rows: Math.min(9, text.split('\n').length + (text.includes('\n') ? 0 : 2)), spellcheck: 'false', onfocus: (e) => e.target.select() });
      box.value = text;
      return el('div.way', {}, field(label, box), button('btn', '复制', `复制 ${label}`, () => copy(text)));
    }),
  ]);
}

export async function openKeys() {
  const answer = await attempt(() => request('GET', 'keys'));
  if (!answer) return;
  const list = el('ul.helpers');
  const draw = (keys) => {
    list.replaceChildren(...keys.map((k) => {
      let asked = false;
      const back = button('quiet.danger', '收回', `收回密钥 ${k.name}`, async () => {
        if (!asked) { asked = true; back.textContent = '确定收回'; return; }
        const done = await attempt(() => request('DELETE', `keys/${k.id}`));
        if (done) { draw(done.keys); toast(`已收回“${k.name}”，用它的 agent 马上断开`); }
      });
      back.addEventListener('blur', () => { asked = false; back.textContent = '收回'; });
      return el('li', {}, el('span', {}, el('strong', { text: k.mine ? k.name : `${k.holder ?? '站长'}（${k.name}）` }),
        el('small', { text: `${k.publish ? '可以写入和发布页面' : k.write ? '可以写入' : '只查询和提方案'}，${day(k.createdAt)}建，${k.lastAt ? `最近使用 ${day(k.lastAt)}` : '还没用过'}` })), back);
    }));
    list.hidden = !keys.length;
  };
  draw(answer.keys);
  const form = openDialog('Agent 密钥（MCP）', [
    el('p.note', { text: 'Claude Code、Codex、Cursor 这类 agent 用它连接这个网站，帮你查询和批量修改。权限不会超过你自己：不能改密码，也不能导入数据。每次改动都在“记录”里，可以撤销。' }),
    list,
    field('给哪个 agent 用', el('input', { name: 'name', maxlength: 24, required: true, autocomplete: 'off', placeholder: '例如：Claude Code' })),
    field('能做什么', el('select', { name: 'level' }, el('option', { value: 'write', text: '可以写入，写入前会先给你看对比' }), el('option', { value: 'read', text: '只查询和提方案，不能写入' }), answer.mayPublish && el('option', { value: 'publish', text: '可以写入，还能发布独立页面' }))),
  ], {
    save: '新建',
    onsave: async (f) => {
      const name = f.elements.name.value.trim();
      const { secret } = await request('POST', 'keys', { name, write: f.elements.level.value !== 'read', publish: f.elements.level.value === 'publish' });
      setTimeout(() => showKey(name, secret)); // after this dialog has closed
    },
  });
  form.elements.name.focus();
}

export async function openAccount() {
  const answer = await attempt(() => request('GET', 'account'));
  if (!answer) return;
  const { enabled, account } = answer;
  const password = desk.me.owner ? '主密码' : '协管密码';
  const go = !account && button('btn.primary', '去绑定', null, async () => {
    // Binding asks for the password, and that is the gate's to do.
    if (await attempt(() => request('POST', 'logout'))) location.assign('/auth/login?from=console');
  });
  const cut = account && button('btn.danger', '解除绑定', null, async () => {
    if (await attempt(() => request('DELETE', 'account'))) { closeDialog(); toast(`已解除绑定，以后用${password}登录`); }
  });
  openDialog('博客账号', [
    el('p.note', { text: account ? `${desk.me.name ?? '站长'} 已绑定博客账号 ${account.displayName}（${account.username}），登录管理台时不用再输密码。`
      : enabled ? `绑定以后，用博客账号就能进管理台，不用再输密码。点“去绑定”会先退出这里，登录博客后再输入一次${password}就好。` : '这个网站没有开通博客登录。' }),
    desk.me.owner && el('p.note', { text: '绑定后，谁能登录你的博客账号，谁就是这里的站长，建议在 Halo 里开启两步验证。主密码一直能用；修改主密码会解除绑定。' }),
    el('p.note', { text: '绑定只影响这个网站，不会改变你在博客里的权限。' }),
  ], { extra: el('div.actions', {}, enabled && go, cut) });
}
