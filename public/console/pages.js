// The pages the editors' agents put online: what there is, and taking one down.
import { el } from '../common.js';
import { desk, request } from './desk.js';
import { attempt, button, toast, when } from './ui.js';

const stateOf = (p) => (p.online ? '在线' : p.blocked ? '站长已下架' : '已下架');

export function pagesBlock() {
  const mine = (p) => desk.me.owner || !p.blocked;
  const set = async (p, online) => {
    if (await attempt(() => request('PATCH', `pages/${p.id}`, { online }))) toast(online ? `“${p.name}”已恢复上线` : `“${p.name}”已下架，访客马上看不到了${desk.me.owner ? '，只有你能恢复' : ''}`);
  };
  return el('section.block', {}, el('h2', { text: '独立页面' }),
    el('p.note', { text: '协作者的 agent 直接发布的页面，网址是 /p/ 开头。它们在沙箱里运行，碰不到管理台和登录状态。发布和修改都在“记录”里，可以退回上一版。' }),
    desk.pages.length ? el('ul.list.options', {}, ...desk.pages.map((p) => {
      let asked = false;
      const gone = button('quiet.danger', '删除', `删除页面 ${p.name}`, async () => {
        if (!asked) { asked = true; gone.textContent = '确定删除'; return; }
        if (await attempt(() => request('DELETE', `pages/${p.id}`))) toast(`已删除“${p.name}”，可以在“记录”里撤销`);
      });
      gone.addEventListener('blur', () => { asked = false; gone.textContent = '删除'; });
      return el('li', {}, el('span', {}, el('strong', { text: p.name }), el('small', { text: `/p/${p.id}，${stateOf(p)}，${p.author}，${when(p.updatedAt)}` })),
        el('div.actions', {}, p.online && el('a.quiet', { href: `/p/${p.id}`, target: '_blank', rel: 'noopener', text: '打开' }),
          mine(p) && button('quiet', p.online ? '下架' : '恢复', `${p.online ? '下架' : '恢复'} ${p.name}`, () => set(p, !p.online), `page-${p.id}`), mine(p) && gone));
    })) : el('p.vacant', { text: '还没有。站长在“协管密码”里允许后，协管就能建“可以发布页面”的 Agent 密钥。' }));
}
