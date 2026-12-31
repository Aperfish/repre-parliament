// Settings: the layout and the words of the public page, exports and imports, and the passwords.
import { drawChamber } from '../chamber.js';
import { el } from '../common.js';
import { toSvg } from '../hemicycle.js';
import { desk, request, total } from './desk.js';
import { attempt, button, download, field, openDialog, toast, viewHead } from './ui.js';

const MIN_PASSWORD = 10;
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // none that look like another
const day = () => new Date().toLocaleDateString('sv');

export function setupSettings({ box }) {
  /* ---- Layout and words: a form with the hemicycle beside it ---- */
  const drawing = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  drawing.id = 'preview-layout';
  const tally = el('figcaption');
  const holder = el('div.layout-form');
  const read = (form) => { const d = Object.fromEntries(new FormData(form)); return { ...d, minRows: Number(d.minRows || 0), seatScale: Number(d.seatScale) }; };
  let form = null;
  const changed = () => Boolean(form) && Object.entries(read(form)).some(([key, value]) => value !== desk.state.settings[key]);
  let unsaved = false;
  function preview() {
    const { nrows = 0 } = drawChamber(drawing, { ...desk.state, settings: { ...desk.state.settings, ...read(form) } }, { names: false });
    tally.textContent = `${total()} 席，${nrows} 行`;
  }
  function drawForm() {
    const s = desk.state.settings;
    const error = el('p.error', { role: 'alert', hidden: true });
    const save = el('button.btn.primary', { text: '保存' });
    const back = button('btn', '还原', '还原', () => { drawForm(); });
    const settle = () => { unsaved = changed(); save.disabled = back.disabled = !unsaved; };
    form = el('form', {},
      el('div.row', {},
        field('填充方式', el('select', { name: 'strategy' }, ...[['default', '各行均匀铺开'], ['empty_inner', '空出内圈'], ['outer_priority', '先坐满外圈']].map(([value, text]) => el('option', { value, text, selected: value === s.strategy })))),
        field('最少行数，0 为自动', el('input', { name: 'minRows', type: 'number', min: 0, max: 30, value: s.minRows })),
        field('席位大小', el('input', { name: 'seatScale', type: 'range', min: 0.3, max: 1, step: 0.02, value: s.seatScale }))),
      el('div.row', {}, field('标题', el('input', { name: 'title', value: s.title, maxlength: 24, required: true })), field('副标题', el('input', { name: 'subtitle', value: s.subtitle, maxlength: 60 }))),
      field('官网档案链接', el('input', { name: 'profileUrl', value: s.profileUrl, required: true, spellcheck: 'false' }), '{id} 会换成玩家 ID。'),
      el('div.row', {}, field('左上角徽标链接', el('input', { name: 'homeUrl', value: s.homeUrl, spellcheck: 'false' })),
        field('官网小镇名', el('input', { name: 'town', value: s.town, maxlength: 24 }), '不用写『』。留空就不显示小镇介绍。')),
      error, el('div.foot', {}, back, save));
    form.addEventListener('input', () => { settle(); preview(); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      error.hidden = true;
      save.disabled = true;
      unsaved = false; // so that the answer draws the form anew, as the server tidied it
      try { await request('PATCH', 'settings', read(form)); toast('已保存，网站上马上生效'); } catch (problem) { error.textContent = problem.message; error.hidden = false; settle(); }
    });
    holder.replaceChildren(form);
    settle();
    preview();
  }
  addEventListener('beforeunload', (e) => { if (unsaved) e.preventDefault(); });

  /* ---- Exports and imports ---- */
  const exportData = () => { download(`众议院-${day()}.json`, 'application/json', JSON.stringify(desk.state, null, 1)); toast('已导出。认领关系和徽标图片不在文件里。'); };
  const exportDrawing = () => download(`议会图-${day()}.svg`, 'image/svg+xml', toSvg(desk.state.factions, desk.state.settings));
  function openImport() {
    const file = el('input', { type: 'file', accept: '.json,application/json', required: true });
    const summary = el('p.note', { text: '导入会替换现有的全部派系、成员和设置。徽标图片不在文件里。' });
    let data = null;
    file.addEventListener('change', async () => {
      data = null;
      try {
        data = JSON.parse(await file.files[0].text());
        const people = data.factions.reduce((n, f) => n + f.members.length, 0);
        summary.textContent = `文件里有 ${data.factions.length} 个派系、${people} 名成员。导入后，现有的 ${desk.state.factions.length} 个派系、${total()} 名成员会被替换。`;
      } catch { data = null; summary.textContent = '这个文件不是从这里导出的数据，请换一个。'; }
    });
    openDialog('导入数据', [field('从这里导出过的 JSON 文件', file), summary], {
      save: '替换现有数据',
      onsave: async () => { if (!data) throw new Error('请先选择要导入的文件'); await request('PUT', 'import', data); toast(`已导入，共 ${total()} 席`); },
    });
  }

  /* ---- Passwords ---- */
  const openPassword = () => openDialog('修改密码', [
    field('当前密码', el('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
    field('新密码', el('input', { name: 'next', type: 'password', autocomplete: 'new-password', minlength: MIN_PASSWORD, required: true }), `至少 ${MIN_PASSWORD} 位。修改后所有设备都要重新登录。`),
    field('再输入一次新密码', el('input', { name: 'again', type: 'password', autocomplete: 'new-password', required: true })),
  ], {
    save: '修改密码',
    onsave: async (f) => {
      if (f.next.value !== f.again.value) throw new Error('两次输入的新密码不一致');
      await request('POST', 'password', { current: f.current.value, next: f.next.value });
      await request('GET', 'state').catch(() => {}); // signed out by now, which leads back to the gate
      toast('密码已修改，请用新密码登录');
    },
  });
  function makePassword() {
    const letters = [];
    while (letters.length < 16) for (const n of crypto.getRandomValues(new Uint8Array(32))) if (n < LETTERS.length * 8 && letters.length < 16) letters.push(LETTERS[n % LETTERS.length]);
    return letters.join('').replace(/(.{4})(?=.)/g, '$1-');
  }
  async function openHelpers() {
    const answer = await attempt(() => request('GET', 'helpers'));
    if (!answer) return;
    const list = el('ul.helpers');
    const dayOf = (at) => new Date(at).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
    const draw = (helpers) => {
      list.replaceChildren(...helpers.map((h) => {
        let asked = false;
        const back = button('quiet.danger', '收回', `收回 ${h.name} 的密码`, async () => {
          if (!asked) { asked = true; back.textContent = '确定收回'; return; }
          const done = await attempt(() => request('DELETE', `helpers/${h.id}`));
          if (done) { draw(done.helpers); toast(`已收回 ${h.name} 的密码，登录着的设备也已退出`); }
        });
        back.addEventListener('blur', () => { asked = false; back.textContent = '收回'; });
        return el('li', {}, el('span', {}, el('strong', { text: h.name }), el('small', { text: `${dayOf(h.createdAt)}建，${h.lastAt ? `最近登录 ${dayOf(h.lastAt)}` : '还没登录过'}` })), back);
      }));
      list.hidden = !helpers.length;
    };
    draw(answer.helpers);
    // Shown as it is typed: it is to be passed on, and cannot be looked up later.
    const password = el('input', { name: 'password', value: makePassword(), minlength: MIN_PASSWORD, maxlength: 200, required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const f = openDialog('协管密码', [
      el('p.note', { text: '给每个帮忙的人单独建一个。用它登录后可以管理成员、机器、公告和认领，但不能改密码，也不能导入数据。' }),
      list,
      field('给谁用', el('input', { name: 'name', maxlength: 24, required: true, autocomplete: 'off', placeholder: '例如：小明' })),
      el('div.row', {}, field('密码', password), button('btn.fit', '换一个', '换一个密码', () => { password.value = makePassword(); })),
      el('p.note', { text: `可以改成自己想的，至少 ${MIN_PASSWORD} 位。建好以后看不到原文，请马上发给对方；忘了就收回重建。` }),
    ], {
      save: '新增并复制',
      onsave: async (made) => {
        const [name, secret] = [made.elements.name.value.trim(), password.value];
        await request('POST', 'helpers', { name, password: secret });
        const copied = await navigator.clipboard.writeText(`管理台 ${location.origin}/console\n密码 ${secret}`).then(() => true, () => false);
        toast(copied ? `已给${name}建好，网址和密码已复制，发给对方就行` : `已给${name}建好，密码是 ${secret}`);
      },
    });
    f.elements.name.focus();
  }

  /* ---- The section ---- */
  const option = (title, text, ...buttons) => el('li', {}, el('span', {}, el('strong', { text: title }), el('small', { text })), el('div.actions', {}, ...buttons));
  const rest = el('div');
  box.append(viewHead('设置', '改动保存后，网站上马上生效。'),
    el('section.block.layout', { id: 'layout' }, el('h2', { text: '排布与文字' }), holder, el('figure', {}, el('div', { inert: true, 'aria-hidden': 'true' }, drawing), tally)), rest);
  return {
    exportData, exportDrawing, openHelpers,
    render() {
      // What is being typed is not thrown away because something else was saved.
      if (!unsaved) drawForm(); else preview();
      rest.replaceChildren(
        el('section.block', {}, el('h2', { text: '数据' }), el('ul.list.options', {},
          option('导出数据', '派系、成员、公告、机器和设置，JSON 文件，可以再导入。', button('btn', '导出 JSON', '导出数据', exportData, 'export')),
          option('导出议会图', '现在的席位图，SVG 矢量图。', button('btn', '导出 SVG', '导出议会图', exportDrawing, 'export-svg')),
          desk.me.owner && option('导入数据', '用导出过的文件替换现有的全部内容。', button('btn.danger', '导入', '导入数据', openImport, 'import')))),
        desk.me.owner ? el('section.block', {}, el('h2', { text: '密码' }), el('ul.list.options', {},
          option('协管密码', '给帮忙的人单独建，随时可以收回。', button('btn', '管理', '管理协管密码', openHelpers, 'helpers')),
          option('主密码', '修改后所有设备都要重新登录，协管密码不变。', button('btn', '修改', '修改主密码', openPassword, 'password')))) : '');
    },
  };
}
