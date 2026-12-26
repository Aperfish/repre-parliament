// Notices: what the console itself adds to the 动态 section of the public page.
import { el } from '../common.js';

const SHOWN = 6;
const today = () => new Date().toLocaleDateString('sv', { timeZone: 'Asia/Shanghai' });

export function setupNotices({ request, attempt, toast, openDialog, field, getState }) {
  const list = el('ul');
  const more = el('button.quiet', { type: 'button', onclick: () => { all = !all; render(); } });
  const status = el('p');
  let all = false;
  document.getElementById('notices').append(
    el('div.names-head', {}, el('h2', { text: '动态' }), status, el('button.btn', { type: 'button', text: '发布公告', onclick: () => edit() })), list, more);

  function edit(notice) {
    const isNew = !notice;
    const n = notice ?? { day: today(), title: '', body: '', link: '' };
    const body = el('textarea', { name: 'body', rows: 5, maxlength: 2000 });
    body.value = n.body;
    openDialog(isNew ? '发布公告' : '编辑公告', [
      el('div.row', {},
        el('label.grow', {}, '标题', el('input', { name: 'title', value: n.title, maxlength: 80, required: true, autofocus: isNew })),
        field('日期', el('input', { name: 'day', type: 'date', value: n.day, required: true }))),
      field('正文，可以不填', body),
      field('链接，可以不填', el('input', { name: 'link', type: 'url', value: n.link, spellcheck: 'false', placeholder: 'https://' })),
    ], {
      save: isNew ? '发布' : '保存',
      onsave: async (form) => {
        const data = Object.fromEntries(new FormData(form));
        await request(isNew ? 'POST' : 'PATCH', isNew ? 'notices' : `notices/${n.id}`, data);
        toast(isNew ? `已发布“${data.title.trim()}”` : '已保存');
      },
    });
  }
  async function remove(notice) {
    const done = await attempt(() => request('DELETE', `notices/${notice.id}`));
    if (done) toast(`已删除“${notice.title}”`, { action: { label: '撤销', run: () => attempt(() => request('POST', 'notices', done.removed)) } });
  }

  function render() {
    const { notices } = getState();
    status.textContent = '公告显示在众议院页面的“动态”里。名单里的人在官网社区发的动态和官网更新日志会自动出现，不用在这里填。';
    list.replaceChildren(...(all ? notices : notices.slice(0, SHOWN)).map((n) => el('li', {},
      el('time', { text: n.day }), el('span', { text: n.title }),
      el('button.quiet', { type: 'button', text: '编辑', 'aria-label': `编辑公告 ${n.title}`, onclick: () => edit(n) }),
      el('button.quiet', { type: 'button', text: '删除', 'aria-label': `删除公告 ${n.title}`, onclick: () => remove(n) }))));
    more.hidden = notices.length <= SHOWN;
    more.textContent = all ? '收起' : `显示全部 ${notices.length} 条`;
  }
  return { render };
}
