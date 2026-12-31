// Members and factions: the board, moving people one by one or many at once, and the dialogs to edit them.
import { el, emblem, face, readable } from '../common.js';
import { desk, request, total } from './desk.js';
import { nameFields } from './names.js';
import { PALETTE } from './palette.js';
import { attempt, button, chip, closeDialog, field, openDialog, textarea, toast, viewHead } from './ui.js';

export const factionOptions = (selected) => desk.state.factions.map((f) => el('option', { value: f.id, text: f.name, selected: f.id === selected }));
const tint = (faction) => ({ vars: { tint: faction.color, 'tint-text': readable(faction.color) } });

export function setupMembers({ box, go }) {
  const status = el('p');
  const filter = el('input', { type: 'search', placeholder: '筛选 ID、职务或曾用名', 'aria-label': '筛选成员', autocomplete: 'off', spellcheck: 'false', oninput: () => renderBoard() });
  const chips = el('div.chips', { role: 'group', 'aria-label': '只看一个派系' });
  const board = el('div.board');
  const bar = el('div.selection', { role: 'region', 'aria-label': '已选的成员', hidden: true });
  box.append(
    viewHead('成员与派系', status, button('btn', '新增派系', '新增派系', () => editFaction(), 'new-faction'), button('btn.primary', '添加成员', '添加成员', () => add(only), 'add-members')),
    el('div.tools', {}, filter, chips), board, bar);

  let only = ''; // id of the one faction shown, or none
  const picked = new Set();
  let lastPicked = null;
  const find = (id) => { for (const faction of desk.state.factions) { const member = faction.members.find((m) => m.id === id); if (member) return { member, faction }; } return null; };
  const undo = (before) => ({ label: '撤销', run: () => attempt(() => request('POST', 'members/arrange', { groups: before })) });

  /* ---- The board ---- */
  function shownOf(faction) {
    const query = filter.value.trim().toLowerCase();
    return faction.members.filter((m) => [m.name, m.title, ...(m.formerNames ?? [])].some((s) => s.toLowerCase().includes(query)));
  }
  function render(arg) {
    const { factions } = desk.state;
    only = factions.some((f) => f.id === arg) ? arg : '';
    for (const id of picked) if (!find(id)) picked.delete(id);
    status.replaceChildren(el('span', { text: `${total()} 人，${factions.length} 个派系。` }),
      el('span.by-mouse', { text: '拖动可以换席位；拖到上面的派系名上，就移到那个派系。点名字编辑。' }), el('span.by-touch', { text: '勾选后可以一起移到别的派系。点名字编辑。' }));
    chips.replaceChildren(chip('全部', total(), !only, () => go('members', { replace: true }), { 'data-key': 'chip-all' }),
      ...factions.map((f) => chip(f.name, f.members.length, f.id === only, () => go(`members/${f.id}`, { replace: true }), { 'data-key': `chip-${f.id}`, 'data-faction': f.id, ...tint(f) })));
    renderBoard();
  }
  function renderBoard() {
    const scroll = new Map([...board.querySelectorAll('.column')].map((c) => [c.dataset.id, c.querySelector('ol').scrollTop]));
    const filtering = Boolean(filter.value.trim());
    const factions = desk.state.factions.filter((f) => !only || f.id === only).map((faction) => ({ faction, shown: shownOf(faction) })).filter(({ shown }) => !filtering || shown.length);
    board.classList.toggle('single', Boolean(only));
    board.replaceChildren(...factions.map(({ faction, shown }) => {
      const all = shown.length > 0 && shown.every((m) => picked.has(m.id));
      return el('section.column', { 'data-id': faction.id, ...tint(faction) },
        el('header', {}, emblem(faction), el('h2', { text: faction.name }), el('span.count', { text: faction.members.length }),
          shown.length > 0 && button('quiet', all ? '取消' : '全选', `${all ? '取消选择' : '选择'}${faction.name}的成员`, () => { for (const m of shown) if (all) picked.delete(m.id); else picked.add(m.id); renderBoard(); }, `all-${faction.id}`),
          button('quiet', '编辑', `编辑派系 ${faction.name}`, () => editFaction(faction), `faction-${faction.id}`)),
        el('ol', {}, ...shown.map((member) => row(member, faction, !filtering)), !shown.length && el('li.vacant', { text: '还没有成员。可以把别的成员拖到这里。' })));
    }), ...(factions.length ? [] : [el('p.vacant', { text: '没有匹配的成员。' })]));
    for (const c of board.querySelectorAll('.column')) c.querySelector('ol').scrollTop = scroll.get(c.dataset.id) ?? 0;
    renderBar();
  }
  const row = (member, faction, draggable) => el('li.member', { 'data-id': member.id, draggable: String(draggable), 'data-picked': picked.has(member.id) },
    el('label.pick', {}, el('input', { type: 'checkbox', checked: picked.has(member.id), 'aria-label': `选择 ${member.name}`, 'data-key': `pick-${member.id}`, onclick: (e) => pick(member.id, e.currentTarget.checked, e.shiftKey) })),
    el('button.open', { type: 'button', 'aria-label': `编辑 ${member.name}`, 'data-key': `member-${member.id}`, onclick: () => editMember(member, faction) },
      face(member, 30), el('span.id', { text: member.name }, member.title && el('small', { text: member.title }))),
    draggable && el('i.grip', { 'aria-hidden': 'true' }));

  /* ---- Many at once ---- */
  /** With Shift, everyone between the last one and this. */
  function pick(id, on, range) {
    const order = [...board.querySelectorAll('.member')].map((n) => n.dataset.id);
    const [a, b] = [order.indexOf(lastPicked), order.indexOf(id)];
    for (const each of range && a >= 0 ? order.slice(Math.min(a, b), Math.max(a, b) + 1) : [id]) if (on) picked.add(each); else picked.delete(each);
    lastPicked = id;
    for (const node of board.querySelectorAll('.member')) {
      const is = picked.has(node.dataset.id);
      node.toggleAttribute('data-picked', is);
      node.querySelector('input').checked = is;
    }
    renderBar();
  }
  function renderBar() {
    bar.hidden = !picked.size;
    box.classList.toggle('selecting', picked.size > 0);
    if (!picked.size) return;
    bar.replaceChildren(el('p', {}, '已选 ', el('b', { text: picked.size }), ' 人，移到'),
      el('div.targets', {}, ...desk.state.factions.map((f) => el('button.target', { type: 'button', text: f.name, 'aria-label': `移到${f.name}`, onclick: () => move([...picked], f), ...tint(f) }))),
      button('btn', '取消选择', '取消选择', clear));
  }
  const clear = () => { picked.clear(); renderBoard(); };
  /** `ids` go to the end of the faction, in the order they have on the board. */
  async function move(ids, faction) {
    const order = desk.state.factions.flatMap((f) => f.members.map((m) => m.id)).filter((id) => ids.includes(id));
    const one = order.length === 1 && find(order[0]).member.name;
    const done = await attempt(() => request('POST', 'members/move', { ids: order, factionId: faction.id }));
    if (!done) return;
    clear();
    toast(done.moved ? `已把${one ? ` ${one} ` : ` ${done.moved} 人`}移到${faction.name}` : `已经在${faction.name}了`, done.moved ? { action: undo(done.before) } : {});
  }
  addEventListener('keydown', (e) => { if (e.key === 'Escape' && picked.size && !box.hidden && !document.querySelector('dialog[open]')) clear(); });

  /* ---- Dragging: a chosen member takes the other chosen ones along ---- */
  let dragged = null;
  const clearMarks = () => box.querySelectorAll('.before, .after, .over').forEach((n) => n.classList.remove('before', 'after', 'over'));
  function dropPoint(e) {
    const onto = e.target.closest?.('.chip[data-faction]');
    if (onto) return { onto, factionId: onto.dataset.faction };
    const column = e.target.closest?.('.column');
    if (!column) return null;
    if (dragged.length > 1) return { onto: column, factionId: column.dataset.id };
    const items = [...column.querySelectorAll('.member')].filter((n) => n.dataset.id !== dragged[0]);
    const flowing = board.classList.contains('single'); // side by side, so left of the middle comes before
    const index = items.findIndex((n) => { const r = n.getBoundingClientRect(); return flowing ? e.clientY < r.top || (e.clientY < r.bottom && e.clientX < r.left + r.width / 2) : e.clientY < r.top + r.height / 2; });
    return { onto: column, factionId: column.dataset.id, items, index: index < 0 ? items.length : index };
  }
  box.addEventListener('dragstart', (e) => {
    const item = e.target.closest?.('.member');
    if (!item) return;
    const { id } = item.dataset;
    dragged = picked.has(id) ? [...picked] : [id];
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', find(id).member.name);
    for (const node of board.querySelectorAll('.member')) node.classList.toggle('dragging', dragged.includes(node.dataset.id));
  });
  box.addEventListener('dragover', (e) => {
    const point = dragged && dropPoint(e);
    clearMarks();
    if (!point) return;
    e.preventDefault();
    point.onto.classList.add('over');
    if (!point.items) return;
    if (point.index < point.items.length) point.items[point.index].classList.add('before');
    else point.items.at(-1)?.classList.add('after');
  });
  box.addEventListener('drop', async (e) => {
    const point = dragged && dropPoint(e);
    if (!point) return;
    e.preventDefault();
    const target = desk.state.factions.find((f) => f.id === point.factionId);
    if (!point.items) { move(dragged, target); return; }
    const { member, faction } = find(dragged[0]);
    const before = [...new Set([faction, target])].map((f) => ({ factionId: f.id, ids: f.members.map((m) => m.id) }));
    if (faction === target && faction.members.indexOf(member) === point.index) return;
    const done = await attempt(() => request('PATCH', `members/${member.id}`, { factionId: target.id, index: point.index }));
    if (done) toast(faction === target ? `${member.name} 换到第 ${point.index + 1} 席` : `已把 ${member.name} 移到${target.name}`, { action: undo(before) });
  });
  box.addEventListener('dragend', () => { dragged = null; clearMarks(); board.querySelectorAll('.dragging').forEach((n) => n.classList.remove('dragging')); });

  /* ---- Dialogs ---- */
  function add(factionId) {
    const form = openDialog('添加成员', [
      field('玩家 ID', el('textarea', { name: 'names', rows: 5, placeholder: '一行一个，可以一次粘贴多个', autocapitalize: 'off', spellcheck: 'false', required: true })),
      field('派系', el('select', { name: 'factionId' }, ...factionOptions(factionId))),
    ], {
      save: '添加',
      onsave: async (f) => {
        const done = await request('POST', 'members', { factionId: f.factionId.value, names: f.names.value.split(/[\s,，、;；]+/).filter(Boolean) });
        const missing = done.withoutIcon.length ? `，其中 ${done.withoutIcon.join('、')} 查不到正版账号，用默认头像` : '';
        toast(`已添加 ${done.added.length} 人${missing}`);
      },
    });
    form.names.focus();
  }
  async function remove(member) {
    const done = await attempt(() => request('DELETE', `members/${member.id}`));
    if (!done) return;
    closeDialog();
    toast(`已删除 ${member.name}`, { action: { label: '撤销', run: () => attempt(() => request('POST', 'members/restore', done.removed)) } });
  }
  function editMember(member, faction) {
    const uuid = el('input', { name: 'uuid', value: member.uuid ?? '', autocomplete: 'off', spellcheck: 'false' });
    const account = nameFields(member, uuid);
    const form = openDialog('编辑成员', [
      el('div.who', {}, face(member, 48), el('div.grow', {}, field('玩家 ID', el('input', { name: 'name', value: member.name, required: true, autocomplete: 'off', spellcheck: 'false' })))),
      el('div.row', {},
        field('派系', el('select', { name: 'factionId' }, ...factionOptions(faction.id))),
        field('席次', el('input', { name: 'seat', type: 'number', min: 1, value: faction.members.indexOf(member) + 1, required: true }))),
      field('职务', el('input', { name: 'title', value: member.title, maxlength: 40, placeholder: '例如：镇长' })),
      field('简介', textarea('bio', member.bio, 5, 600)),
      el('div.row', {},
        field('UUID，决定显示哪个头像', uuid),
        el('button.btn.fit', { type: 'button', text: '按 ID 查询', onclick: async (e) => {
          const self = e.currentTarget;
          self.disabled = true;
          const found = await attempt(() => request('GET', `lookup?name=${encodeURIComponent(form.name.value.trim())}`));
          self.disabled = false;
          if (found?.player) { uuid.value = found.player.uuid; account.refresh(); }
          else if (found) toast('正版账号里没有这个 ID，可以手动填写 UUID。', { bad: true });
        } })),
      ...account.nodes,
    ], {
      extra: button('btn.danger', '删除', `删除 ${member.name}`, () => remove(member)),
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
    const { factions } = desk.state;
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
        !isNew && field('从左数第几个', el('input', { name: 'position', type: 'number', min: 1, max: factions.length, value: factions.indexOf(f) + 1, required: true }))),
      el('div.row', {}, el('div.fit', {}, field('颜色', colour)), el('div.swatches', {}, ...swatches)),
      el('div.row', {}, el('div.fit', {}, now), field('徽标', upload, '透明底的 PNG、WebP 或 SVG，会自动染成派系颜色。'),
        f.logo && el('button.btn.danger.fit', { type: 'button', text: '移除', onclick: () => { dropLogo = true; upload.value = ''; mark(); } })),
      field('说明', textarea('description', f.description, 3, 400), '展开派系时显示。'),
    ], {
      save: isNew ? '新增' : '保存',
      extra: !isNew && el('button.btn.danger', {
        type: 'button', text: '删除派系', disabled: f.members.length > 0, title: f.members.length ? '先把成员移走或删除，才能删除派系' : null,
        onclick: async () => { if (await attempt(() => request('DELETE', `factions/${f.id}`))) { closeDialog(); toast(`已删除派系“${f.name}”`); } },
      }),
      onsave: async (form) => {
        const data = Object.fromEntries(new FormData(form));
        const position = Number(data.position) - 1;
        const patch = { name: data.name, color: data.color, description: data.description, ...(!isNew && position !== factions.indexOf(f) && { index: position }) };
        const id = isNew ? (await request('POST', 'factions', patch)).id : f.id;
        if (!isNew) await request('PATCH', `factions/${id}`, patch);
        if (upload.files[0]) await request('PUT', `logos/${id}`, upload.files[0]);
        else if (dropLogo) await request('DELETE', `logos/${id}`);
      },
    });
    mark();
  }
  return { render, add, editMember, editFaction };
}
