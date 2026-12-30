import { drawChamber } from '../chamber.js';
import { el, emblem, face, readable } from '../common.js';
import { toSvg } from '../hemicycle.js';
import { createClaims } from './claims.js';
import { setupMachines } from './machines.js';
import { setupNames } from './names.js';
import { setupNotices } from './notices.js';
import { PALETTE } from './palette.js';

const $ = (id) => document.getElementById(id);
const dialog = $('dialog');
const MIN_PASSWORD = 10;
let state = null;
let me = null; // { owner, name }: whose password this is

/* ---- Server ---- */
async function request(method, path, body) {
  const file = body instanceof Blob;
  let res;
  try {
    res = await fetch(`/api/console/${path}`, {
      method,
      headers: body && !file ? { 'Content-Type': 'application/json' } : {},
      body: file ? body : body && JSON.stringify(body),
    });
  } catch { throw new Error('连不上服务器，请检查网络后重试。'); }
  const data = await res.json().catch(() => ({ error: `服务器返回了意外的内容（${res.status}）` }));
  if (res.status === 401 && path !== 'login') showGate(true);
  if (!res.ok) throw new Error(data.error);
  if (data.state) { state = data.state; me = data.me; render(); claims.render(data.claims, state); machines.render(data.requests); }
  return data;
}

/* ---- Messages ---- */
let toastTimer;
function toast(message, { bad = false, action } = {}) {
  clearTimeout(toastTimer);
  const box = $('toast');
  box.classList.toggle('bad', bad);
  box.replaceChildren(el('span', { text: message }), action ? el('button.btn', { type: 'button', text: action.label, onclick: () => { box.hidden = true; action.run(); } }) : '');
  box.hidden = false;
  toastTimer = setTimeout(() => { box.hidden = true; }, action ? 9000 : 4500);
}
const attempt = async (work) => { try { return await work(); } catch (error) { toast(error.message, { bad: true }); return null; } };

/* ---- Sign in ---- */
async function showGate(configured) {
  dialog.close();
  $('desk').hidden = true;
  $('gate').hidden = false;
  $('login').hidden = !configured;
  $('setup').hidden = configured;
  if (configured) $('login').password.focus();
}
async function start() {
  const session = await attempt(() => request('GET', 'session'));
  if (!session) return;
  if (!session.signedIn) { showGate(session.configured); return; }
  await attempt(() => request('GET', 'state'));
}
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const error = form.querySelector('.error');
  const button = form.querySelector('button');
  error.hidden = true;
  button.disabled = true;
  try {
    await request('POST', 'login', { password: form.password.value });
    form.reset();
    await request('GET', 'state');
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
    form.password.select();
  } finally { button.disabled = false; }
});
$('logout').addEventListener('click', () => attempt(async () => { await request('POST', 'logout'); showGate(true); }));

/* ---- Main view ---- */
const names = setupNames({ request, attempt, toast, getState: () => state, editMember });
const total = () => state.factions.reduce((n, f) => n + f.members.length, 0);
const factionOptions = (selected) => state.factions.map((f) => el('option', { value: f.id, text: f.name, selected: f.id === selected }));

function render() {
  $('gate').hidden = true;
  $('desk').hidden = false;
  $('me').hidden = me.owner;
  $('me').textContent = `协管：${me.name}`;
  for (const id of ['open-helpers', 'open-password']) $(id).hidden = !me.owner;
  drawPreview(state.settings);
  const select = $('add').factionId;
  select.replaceChildren(...factionOptions(select.value));
  renderBoard();
  names.render();
  notices.render();
}
function drawPreview(settings) {
  const { nrows = 0 } = drawChamber($('preview'), { ...state, settings }, { names: false });
  $('tally').textContent = `${total()} 席，${nrows} 行`;
}

function renderBoard() {
  const query = $('filter').value.trim().toLowerCase();
  const scroll = new Map([...document.querySelectorAll('.column')].map((c) => [c.dataset.id, c.querySelector('ol').scrollTop]));
  $('board').replaceChildren(...state.factions.map((faction) => {
    const shown = faction.members.filter((m) => m.name.toLowerCase().includes(query));
    return el('section.column', { 'data-id': faction.id, vars: { tint: faction.color, 'tint-text': readable(faction.color) } },
      el('header', {}, emblem(faction), el('h3', { text: faction.name }), el('span.count', { text: faction.members.length }),
        el('button.quiet', { type: 'button', text: '编辑', 'aria-label': `编辑派系 ${faction.name}`, onclick: () => editFaction(faction) })),
      el('ol', {}, ...shown.map((member) => el('li.member', { 'data-id': member.id, draggable: String(!query) },
        face(member, 26),
        el('span.id', { text: member.name }, member.title && el('small', { text: member.title })),
        el('button.quiet', { type: 'button', text: '编辑', 'aria-label': `编辑 ${member.name}`, onclick: () => editMember(member, faction) }),
        el('button.quiet.danger', { type: 'button', text: '删除', 'aria-label': `删除 ${member.name}`, onclick: () => removeMember(member) }))),
      !shown.length && el('li.vacant', { text: query ? '没有匹配的 ID' : '还没有成员，在上方添加，或把别的成员拖到这里。' })));
  }));
  for (const c of document.querySelectorAll('.column')) c.querySelector('ol').scrollTop = scroll.get(c.dataset.id) ?? 0;
}
$('filter').addEventListener('input', renderBoard);

$('add').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const names = form.names.value.split(/[\s,，、;；]+/).filter(Boolean);
  const button = form.querySelector('button');
  button.disabled = true;
  const done = await attempt(() => request('POST', 'members', { factionId: form.factionId.value, names }));
  button.disabled = false;
  if (!done) return;
  form.names.value = '';
  form.names.focus();
  const missing = done.withoutIcon.length ? `，其中 ${done.withoutIcon.join('、')} 查不到正版账号，用默认头像` : '';
  toast(`已添加 ${done.added.length} 人${missing}`);
});

async function removeMember(member) {
  const done = await attempt(() => request('DELETE', `members/${member.id}`));
  if (!done) return;
  dialog.close();
  toast(`已删除 ${member.name}`, { action: { label: '撤销', run: () => attempt(() => request('POST', 'members/restore', done.removed)) } });
}

/* ---- Drag to reseat ---- */
let dragged = null;
const board = $('board');
const clearMarks = () => board.querySelectorAll('.before, .after, .over').forEach((n) => n.classList.remove('before', 'after', 'over'));
function dropPoint(e) {
  const column = e.target.closest('.column');
  if (!column) return null;
  const items = [...column.querySelectorAll('.member')].filter((n) => n.dataset.id !== dragged);
  const index = items.findIndex((n) => { const r = n.getBoundingClientRect(); return e.clientY < r.top + r.height / 2; });
  return { column, items, index: index < 0 ? items.length : index };
}
board.addEventListener('dragstart', (e) => {
  const item = e.target.closest?.('.member');
  if (!item) return;
  dragged = item.dataset.id;
  e.dataTransfer.effectAllowed = 'move';
  e.dataTransfer.setData('text/plain', item.querySelector('.id').firstChild.textContent);
  item.classList.add('dragging');
});
board.addEventListener('dragover', (e) => {
  const point = dragged && dropPoint(e);
  if (!point) return;
  e.preventDefault();
  clearMarks();
  point.column.classList.add('over');
  if (point.index < point.items.length) point.items[point.index].classList.add('before');
  else point.items.at(-1)?.classList.add('after');
});
board.addEventListener('drop', (e) => {
  const point = dragged && dropPoint(e);
  if (!point) return;
  e.preventDefault();
  const id = dragged;
  attempt(() => request('PATCH', `members/${id}`, { factionId: point.column.dataset.id, index: point.index }));
});
board.addEventListener('dragend', () => { dragged = null; clearMarks(); board.querySelector('.dragging')?.classList.remove('dragging'); });

/* ---- Dialogs ---- */
function openDialog(title, fields, { save = '保存', onsave, extra, aside = false } = {}) {
  dialog.classList.toggle('aside', aside);
  const error = el('p.error', { role: 'alert', hidden: true });
  const submit = el('button.btn.primary', { text: save });
  const form = el('form', { method: 'dialog' }, el('h2', { text: title }), ...fields, error,
    el('div.foot', {}, extra, el('span.spacer'), el('button.btn', { type: 'button', text: onsave ? '取消' : '关闭', onclick: () => dialog.close() }), onsave && submit));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onsave) return;
    error.hidden = true;
    submit.disabled = true;
    try { await onsave(form); dialog.close(); } catch (problem) { error.textContent = problem.message; error.hidden = false; } finally { submit.disabled = false; }
  });
  dialog.replaceChildren(form);
  if (!dialog.open) dialog.showModal();
  return form;
}
const field = (label, control, note) => el('label', {}, label, control, note && el('span.note', { text: note }));
const textarea = (name, value, rows, max) => { const t = el('textarea', { name, rows, maxlength: max }); t.value = value; return t; };

function editMember(member, faction) {
  const icon = face(member, 48);
  const uuid = el('input', { name: 'uuid', value: member.uuid ?? '', autocomplete: 'off', spellcheck: 'false' });
  const account = names.fields(member, uuid);
  const form = openDialog('编辑成员', [
    el('div.who', {}, icon, el('div.grow', {}, field('玩家 ID', el('input', { name: 'name', value: member.name, required: true, autocomplete: 'off', spellcheck: 'false' })))),
    el('div.row', {},
      field('派系', el('select', { name: 'factionId' }, ...factionOptions(faction.id))),
      field('席次', el('input', { name: 'seat', type: 'number', min: 1, value: faction.members.indexOf(member) + 1, required: true }))),
    field('职务', el('input', { name: 'title', value: member.title, maxlength: 40, placeholder: '例如：镇长' })),
    field('简介', textarea('bio', member.bio, 5, 600)),
    el('div.row', {},
      field('UUID，决定显示哪个头像', uuid),
      el('button.btn.fit', { type: 'button', text: '按 ID 查询', onclick: async (e) => {
        const button = e.currentTarget;
        button.disabled = true;
        const found = await attempt(() => request('GET', `lookup?name=${encodeURIComponent(form.name.value.trim())}`));
        button.disabled = false;
        if (found?.player) { uuid.value = found.player.uuid; account.refresh(); }
        else if (found) toast('正版账号里没有这个 ID，可以手动填写 UUID。', { bad: true });
      } })),
    ...account.nodes,
  ], {
    extra: el('button.btn.danger', { type: 'button', text: '删除', onclick: () => removeMember(member) }),
    onsave: (f) => {
      const data = Object.fromEntries(new FormData(f));
      const moved = data.factionId !== faction.id || Number(data.seat) !== faction.members.indexOf(member) + 1;
      return request('PATCH', `members/${member.id}`, {
        title: data.title, bio: data.bio, ...account.patch(),
        // Left out when untouched, so that saving never undoes a rename found while the dialog was open.
        ...(data.name !== member.name && { name: data.name }), ...(data.uuid !== (member.uuid ?? '') && { uuid: data.uuid }),
        ...(moved && { factionId: data.factionId, index: Number(data.seat) - 1 }),
      });
    },
  });
  account.ready();
}

function editFaction(faction) {
  const isNew = !faction;
  const f = faction ?? { name: '', color: '#DCDA50', description: '', members: [], logo: null };
  const colour = el('input', { type: 'color', name: 'color', value: f.color.toLowerCase() });
  const swatches = PALETTE.map(([name, hex]) => el('button', { type: 'button', title: `${name} ${hex}`, 'aria-label': name, vars: { tint: hex }, onclick: () => { colour.value = hex.toLowerCase(); mark(); } }));
  const upload = el('input', { type: 'file', accept: '.png,.webp,.svg,image/png,image/webp,image/svg+xml' });
  const now = el('div.logo-now');
  let dropLogo = false;
  const mark = () => {
    swatches.forEach((s, i) => s.setAttribute('aria-pressed', String(PALETTE[i][1].toLowerCase() === colour.value)));
    const local = upload.files[0] && URL.createObjectURL(upload.files[0]);
    const logo = local ?? (f.logo && !dropLogo ? `/logo/${f.logo}` : null);
    now.replaceChildren(logo ? el('span.emblem', { vars: { tint: colour.value, logo: `url("${logo}")` } }) : el('span.emblem.plain', { vars: { tint: colour.value } }));
  };
  colour.addEventListener('input', mark);
  upload.addEventListener('change', () => { dropLogo = false; mark(); });
  openDialog(isNew ? '新增派系' : '编辑派系', [
    el('div.row', {},
      field('名称', el('input', { name: 'name', value: f.name, required: true, maxlength: 24, autocomplete: 'off' })),
      !isNew && field('从左数第几个', el('input', { name: 'position', type: 'number', min: 1, max: state.factions.length, value: state.factions.indexOf(f) + 1, required: true }))),
    el('div.row', {}, el('div.fit', {}, field('颜色', colour)), el('div.swatches', {}, ...swatches)),
    el('div.row', {}, el('div.fit', {}, now), field('徽标', upload, '透明底的 PNG、WebP 或 SVG，会自动染成派系颜色。'),
      f.logo && el('button.btn.danger.fit', { type: 'button', text: '移除', onclick: () => { dropLogo = true; upload.value = ''; mark(); } })),
    field('说明', textarea('description', f.description, 3, 400), '展开派系时显示。'),
  ], {
    save: isNew ? '新增' : '保存',
    extra: !isNew && el('button.btn.danger', {
      type: 'button', text: '删除派系', disabled: f.members.length > 0, title: f.members.length ? '先把成员移走或删除，才能删除派系' : null,
      onclick: async () => { if (await attempt(() => request('DELETE', `factions/${f.id}`))) { dialog.close(); toast(`已删除派系“${f.name}”`); } },
    }),
    onsave: async (form) => {
      const data = Object.fromEntries(new FormData(form));
      const position = Number(data.position) - 1;
      const patch = { name: data.name, color: data.color, description: data.description, ...(!isNew && position !== state.factions.indexOf(f) && { index: position }) };
      const id = isNew ? (await request('POST', 'factions', patch)).id : f.id;
      if (!isNew) await request('PATCH', `factions/${id}`, patch);
      if (upload.files[0]) await request('PUT', `logos/${id}`, upload.files[0]);
      else if (dropLogo) await request('DELETE', `logos/${id}`);
    },
  });
  mark();
}
$('new-faction').addEventListener('click', () => editFaction());

$('open-settings').addEventListener('click', () => {
  const s = state.settings;
  const read = (form) => {
    const d = Object.fromEntries(new FormData(form));
    return { ...d, minRows: Number(d.minRows || 0), seatScale: Number(d.seatScale) };
  };
  const form = openDialog('排布与文字', [
    el('fieldset', {}, el('legend', { text: '议席排布' }),
      field('填充方式', el('select', { name: 'strategy' }, ...[['default', '各行均匀铺开'], ['empty_inner', '空出内圈'], ['outer_priority', '先坐满外圈']].map(([value, text]) => el('option', { value, text, selected: value === s.strategy })))),
      el('div.row', {},
        field('最少行数，0 为自动', el('input', { name: 'minRows', type: 'number', min: 0, max: 30, value: s.minRows })),
        field('席位大小', el('input', { name: 'seatScale', type: 'range', min: 0.3, max: 1, step: 0.02, value: s.seatScale })))),
    el('fieldset', {}, el('legend', { text: '文字与链接' }),
      field('标题', el('input', { name: 'title', value: s.title, maxlength: 24, required: true })),
      field('副标题', el('input', { name: 'subtitle', value: s.subtitle, maxlength: 60 })),
      field('官网档案链接', el('input', { name: 'profileUrl', value: s.profileUrl, required: true, spellcheck: 'false' }), '{id} 会换成玩家 ID。'),
      field('左上角徽标链接', el('input', { name: 'homeUrl', value: s.homeUrl, spellcheck: 'false' })),
      field('官网小镇名', el('input', { name: 'town', value: s.town, maxlength: 24 }), '小镇介绍按这个名字从官网取，不用写『』。留空就不显示小镇介绍。')),
  ], { aside: true, onsave: (f) => request('PATCH', 'settings', read(f)) });
  form.addEventListener('input', () => drawPreview({ ...state.settings, ...read(form) }));
});
dialog.addEventListener('close', () => { if (state && !$('desk').hidden) drawPreview(state.settings); });

function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
$('open-backup').addEventListener('click', () => {
  const day = new Date().toLocaleDateString('sv');
  const file = el('input', { type: 'file', accept: '.json,application/json' });
  const summary = el('p.note', { text: '导入会替换现有的全部派系、成员和设置。徽标图片不在文件里。' });
  let data = null;
  file.addEventListener('change', async () => {
    data = null;
    try {
      data = JSON.parse(await file.files[0].text());
      const people = data.factions.reduce((n, f) => n + f.members.length, 0);
      summary.textContent = `文件里有 ${data.factions.length} 个派系、${people} 名成员。导入后，现有的 ${state.factions.length} 个派系、${total()} 名成员会被替换。`;
    } catch { data = null; summary.textContent = '这个文件不是从这里导出的数据，请换一个。'; }
  });
  openDialog('导出与导入', [
    el('div.row', {},
      el('button.btn', { type: 'button', text: '导出数据 (JSON)', onclick: () => download(`众议院-${day}.json`, 'application/json', JSON.stringify(state, null, 1)) }),
      el('button.btn', { type: 'button', text: '导出议会图 (SVG)', onclick: () => download(`议会图-${day}.svg`, 'image/svg+xml', toSvg(state.factions, state.settings)) })),
    ...(me.owner ? [field('导入数据 (JSON)', file), summary] : []),
  ], { save: '替换现有数据', onsave: me.owner && (async () => { if (!data) throw new Error('请先选择要导入的文件'); await request('PUT', 'import', data); toast(`已导入，共 ${total()} 席`); }) });
});

$('open-password').addEventListener('click', () => openDialog('修改密码', [
  field('当前密码', el('input', { name: 'current', type: 'password', autocomplete: 'current-password', required: true })),
  field('新密码', el('input', { name: 'next', type: 'password', autocomplete: 'new-password', minlength: MIN_PASSWORD, required: true }), `至少 ${MIN_PASSWORD} 位。修改后所有设备都要重新登录。`),
  field('再输入一次新密码', el('input', { name: 'again', type: 'password', autocomplete: 'new-password', required: true })),
], {
  save: '修改密码',
  onsave: async (form) => {
    if (form.next.value !== form.again.value) throw new Error('两次输入的新密码不一致');
    await request('POST', 'password', { current: form.current.value, next: form.next.value });
    showGate(true);
    toast('密码已修改，请用新密码登录');
  },
}));

/* ---- Passwords for others ---- */
const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'; // none that look like another
function makePassword() {
  const letters = [];
  while (letters.length < 16) for (const n of crypto.getRandomValues(new Uint8Array(32))) if (n < LETTERS.length * 8 && letters.length < 16) letters.push(LETTERS[n % LETTERS.length]);
  return letters.join('').replace(/(.{4})(?=.)/g, '$1-');
}
$('open-helpers').addEventListener('click', async () => {
  const answer = await attempt(() => request('GET', 'helpers'));
  if (!answer) return;
  const list = el('ul.helpers');
  const day = (at) => new Date(at).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
  const draw = (helpers) => {
    list.replaceChildren(...helpers.map((h) => {
      let asked = false;
      const back = el('button.quiet.danger', { type: 'button', text: '收回', 'aria-label': `收回 ${h.name} 的密码`, onclick: async () => {
        if (!asked) { asked = true; back.textContent = '确定收回'; return; }
        const done = await attempt(() => request('DELETE', `helpers/${h.id}`));
        if (done) { draw(done.helpers); toast(`已收回 ${h.name} 的密码，登录着的设备也已退出`); }
      } });
      back.addEventListener('blur', () => { asked = false; back.textContent = '收回'; });
      return el('li', {}, el('span', {}, el('strong', { text: h.name }), el('small', { text: `${day(h.createdAt)}建，${h.lastAt ? `最近登录 ${day(h.lastAt)}` : '还没登录过'}` })), back);
    }));
    list.hidden = !helpers.length;
  };
  draw(answer.helpers);
  // Shown as it is typed: it is to be passed on, and cannot be looked up later.
  const password = el('input', { name: 'password', value: makePassword(), minlength: MIN_PASSWORD, maxlength: 200, required: true, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
  const form = openDialog('协管密码', [
    el('p.note', { text: '给每个帮忙的人单独建一个。用它登录后可以管理成员、机器、公告和认领，但不能改密码，也不能导入数据。' }),
    list,
    field('给谁用', el('input', { name: 'name', maxlength: 24, required: true, autocomplete: 'off', placeholder: '例如：小明' })),
    el('div.row', {}, field('密码', password), el('button.btn.fit', { type: 'button', text: '换一个', onclick: () => { password.value = makePassword(); } })),
    el('p.note', { text: `可以改成自己想的，至少 ${MIN_PASSWORD} 位。建好以后看不到原文，请马上发给对方；忘了就收回重建。` }),
  ], {
    save: '新增并复制',
    onsave: async (f) => {
      const [name, secret] = [f.name.value.trim(), password.value];
      await request('POST', 'helpers', { name, password: secret });
      const copied = await navigator.clipboard.writeText(`管理台 ${location.origin}/console\n密码 ${secret}`).then(() => true, () => false);
      toast(copied ? `已给${name}建好，网址和密码已复制，发给对方就行` : `已给${name}建好，密码是 ${secret}`);
    },
  });
  form.name.focus();
});

const claims = createClaims({ request, attempt, toast, openDialog, field, factionOptions });
const notices = setupNotices({ request, attempt, toast, openDialog, field, getState: () => state });
const machines = setupMachines({ request, attempt, toast, openDialog, field, getState: () => state });

start();
