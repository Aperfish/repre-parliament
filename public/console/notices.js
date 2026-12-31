// Notices: what the console itself adds to the 动态 section of the public page.
import { el } from '../common.js';
import { desk, request } from './desk.js';
import { attempt, button, closeDialog, field, openDialog, textarea, toast, viewHead } from './ui.js';

const today = () => new Date().toLocaleDateString('sv', { timeZone: 'Asia/Shanghai' });

export function setupNotices({ box }) {
  function edit(notice) {
    const isNew = !notice;
    const n = notice ?? { day: today(), title: '', body: '', link: '' };
    const form = openDialog(isNew ? '发布公告' : '编辑公告', [
      el('div.row', {},
        field('标题', el('input', { name: 'title', value: n.title, maxlength: 80, required: true })),
        el('div.fit', {}, field('日期', el('input', { name: 'day', type: 'date', value: n.day, required: true })))),
      field('正文，可以不填', textarea('body', n.body, 8, 2000)),
      field('链接，可以不填', el('input', { name: 'link', type: 'url', value: n.link, spellcheck: 'false', placeholder: 'https://' })),
    ], {
      save: isNew ? '发布' : '保存',
      extra: !isNew && button('btn.danger', '删除', `删除公告 ${n.title}`, () => { closeDialog(); remove(n); }),
      onsave: async (f) => {
        const data = Object.fromEntries(new FormData(f));
        await request(isNew ? 'POST' : 'PATCH', isNew ? 'notices' : `notices/${n.id}`, data);
        toast(isNew ? `已发布“${data.title.trim()}”` : '已保存');
      },
    });
    form.elements.title.focus();
  }
  async function remove(notice) {
    const done = await attempt(() => request('DELETE', `notices/${notice.id}`));
    if (done) toast(`已删除“${notice.title}”`, { action: { label: '撤销', run: () => attempt(() => request('POST', 'notices', done.removed)) } });
  }
  return {
    edit,
    render() {
      const { notices } = desk.state;
      box.replaceChildren(
        viewHead('公告', '显示在众议院页面的“动态”里。官网社区动态和更新日志会自动出现，不用在这里填。', button('btn.primary', '发布公告', '发布公告', () => edit(), 'new-notice')),
        notices.length
          ? el('ul.list.notices', {}, ...notices.map((n) => el('li', {},
            el('button.open', { type: 'button', 'aria-label': `编辑公告 ${n.title}`, 'data-key': `notice-${n.id}`, onclick: () => edit(n) }, el('time', { text: n.day }), el('span', {}, el('strong', { text: n.title }), n.body && el('small', { text: n.body }))),
            button('quiet.danger', '删除', `删除公告 ${n.title}`, () => remove(n)))))
          : el('p.vacant', { text: '还没有公告。发布后，访客在“动态”里马上能看到。' }));
    },
  };
}
