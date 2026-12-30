// Machines: what visitors sent in, what is registered, and the teleports (/phome) that lead there.
import { accountFace } from '../account-face.js';
import { el } from '../common.js';
import { icon } from '../items.js';
import { machineFields } from '../machine-form.js';
import { WORLDS, mapUrl, placeOf, readPlace, written } from '../place.js';

const SHOWN = 8;
const NEARBY = 48; // blocks within which two machines may be the same one
const STATUS = { on: '', repair: '维修中', off: '已停用' };

export function setupMachines({ request, attempt, toast, openDialog, field, getState }) {
  const box = document.getElementById('machines');
  let all = false;
  let phomesOpen = false;
  const button = (kind, text, label, onclick) => el(`button.${kind}`, { type: 'button', text, 'aria-label': label, onclick });
  const when = (at) => new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  const phomeOf = (m) => getState().phomes.find((p) => p.id === m.phomeId);

  function form(title, value, { save, extra, before = [], onsave }) {
    const fields = machineFields(value, { phomes: getState().phomes, editor: true });
    openDialog(title, [...before, ...fields.nodes], { save, extra, onsave: async (f) => { const machine = fields.read(f); await onsave(machine); } }).classList.add('mform');
  }
  const add = () => form('登记机器', {}, { save: '登记', onsave: async (m) => { await request('POST', 'machines', m); toast(`已登记“${m.name}”`); } });
  const edit = (m) => form('编辑机器', m, {
    save: '保存', onsave: async (data) => { await request('PATCH', `machines/${m.id}`, data); toast('已保存'); },
    extra: button('btn.danger', '删除', `删除 ${m.name}`, () => { document.getElementById('dialog').close(); remove(m); }),
  });
  async function remove(m) {
    const done = await attempt(() => request('DELETE', `machines/${m.id}`));
    if (done) toast(`已删除“${m.name}”`, { action: { label: '撤销', run: () => attempt(() => request('POST', 'machines', done.removed)) } });
  }

  /* ---- Applications ---- */
  /** A registered machine that this may be: the same name, or right beside it. */
  function twin(machine) {
    const at = placeOf(machine, phomeOf(machine));
    return getState().machines.find((m) => {
      const place = placeOf(m, phomeOf(m));
      return m.name.toLowerCase() === machine.name.toLowerCase() || (at && place.world === at.world && machine.place && Math.hypot(place.x - at.x, place.z - at.z) < NEARBY);
    });
  }
  const review = (r) => form(`${r.displayName} 登记的机器`, { ...r.machine, status: 'on' }, {
    before: [el('p.note', { text: `@${r.username} 在 ${when(r.at)} 提交。可以先改再批准，批准后马上公开。` })],
    save: '批准并公开', onsave: async (machine) => { await request('PATCH', `requests/${r.id}`, { action: 'approve', machine }); toast(`“${machine.name}”已公开`); },
    extra: button('btn.danger', '拒绝', `拒绝 ${r.machine.name}`, () => refuse(r)),
  });
  const refuse = (r) => openDialog(`拒绝 ${r.displayName} 登记的“${r.machine.name}”`, [
    field('理由，可以不填', el('textarea', { name: 'reason', rows: 3, maxlength: 200 }), '对方登录后能看到。'),
  ], { save: '拒绝', onsave: async (f) => { await request('PATCH', `requests/${r.id}`, { action: 'reject', reason: f.reason.value }); toast('已拒绝'); } });

  /* ---- Teleports ---- */
  function editPhome(phome) {
    const p = phome ?? { name: '', place: null, note: '' };
    const typed = el('input', { name: 'place', required: true, value: p.place ? written(p.place) : '', autocomplete: 'off', spellcheck: 'false', placeholder: 'X Y Z' });
    const world = el('select', { name: 'world' }, ...Object.entries(WORLDS).map(([key, name]) => el('option', { value: key, text: name, selected: key === p.place?.world })));
    typed.addEventListener('input', () => { const found = readPlace(typed.value); if (found?.world) world.value = found.world; });
    world.addEventListener('change', () => { const found = readPlace(typed.value); if (found) typed.value = written(found); });
    openDialog(phome ? '编辑 PHome' : '登记 PHome', [
      field('名称', el('input', { name: 'name', value: p.name, maxlength: 40, required: true, autocomplete: 'off', spellcheck: 'false' }), '要和游戏里一模一样，玩家复制的指令就是“/phome 名称”。'),
      el('div.row', {}, el('label.grow', {}, '坐标', typed), el('div.fit', {}, field('世界', world))),
      el('p.note', { text: '在游戏里输入 /phome，指着传送点就能看到世界和位置。也可以粘贴 F3+C 的内容或 3D 地图的网址。' }),
      field('备注，可以不填', el('input', { name: 'note', value: p.note, maxlength: 100 }), '只在管理台显示。'),
    ], {
      save: phome ? '保存' : '登记',
      extra: phome && button('btn.danger', '删除', `删除 PHome ${p.name}`, async () => {
        const done = await attempt(() => request('DELETE', `phomes/${p.id}`));
        if (!done) return;
        document.getElementById('dialog').close();
        toast(`已删除 PHome“${p.name}”`, { action: { label: '撤销', run: () => attempt(() => request('POST', 'phomes', done.removed)) } });
      }),
      onsave: async (f) => {
        const found = readPlace(typed.value);
        if (!found) throw new Error('坐标没认出来，需要 X、Y、Z 三个数字');
        await request(phome ? 'PATCH' : 'POST', phome ? `phomes/${p.id}` : 'phomes', { name: f.name.value, place: { ...found, world: world.value }, note: f.note.value });
        toast(phome ? '已保存' : `已登记 PHome“${f.name.value.trim()}”`);
      },
    });
  }

  /* ---- The list ---- */
  const where = (m) => {
    const phome = phomeOf(m);
    const place = placeOf(m, phome);
    return el('span.spot', {}, phome ? `/phome ${phome.name}` : '没有 PHome', place && el('a', { href: mapUrl(place), target: '_blank', rel: 'noopener', title: '在 3D 地图上看', text: `${WORLDS[place.world]} ${written(place)}` }));
  };
  const about = (m, ...more) => [icon(m.items[0] ?? '', 30), el('span.about', {}, el('strong', {}, m.name, STATUS[m.status] && el('em', { text: STATUS[m.status] })), el('small', { text: m.items.join('、') || '还没填产出' }), ...more), where(m)];

  return {
    render(requests) {
      const { machines, phomes } = getState();
      const empty = machines.filter((m) => !m.items.length).length;
      box.replaceChildren(...[
        el('div.names-head', {}, el('h2', {}, '机器点位', requests.length > 0 && el('span.waiting', { text: `${requests.length} 条待审核` })),
          el('p', {}, `公开在“机器”页，共 ${machines.length} 台。`, empty > 0 && `有 ${empty} 台没填产出，按物品搜不到。`),
          el('a.btn', { href: '/machines', target: '_blank', rel: 'noopener', text: '查看' }), button('btn', '登记机器', '登记机器', add)),
        requests.length > 0 && el('ul.asked', {}, ...requests.map((r) => {
          const same = twin(r.machine);
          return el('li', {}, ...about(r.machine, same && el('small.twin', { text: `可能和已登记的“${same.name}”是同一台` })),
            el('span.sender', {}, accountFace(r, 26), el('span', {}, r.displayName, el('small', { text: when(r.at) }))),
            el('span.verdict', {}, button('btn.primary', '查看并批准', `查看并批准 ${r.machine.name}`, () => review(r)), button('btn.danger', '拒绝', `拒绝 ${r.machine.name}`, () => refuse(r))));
        })),
        machines.length > 0 && el('ul', {}, ...(all ? machines : machines.slice(0, SHOWN)).map((m) => el('li', { 'data-status': m.status }, ...about(m),
          button('quiet', '编辑', `编辑 ${m.name}`, () => edit(m)), button('quiet.danger', '删除', `删除 ${m.name}`, () => remove(m))))),
        machines.length > SHOWN && el('button.quiet', { type: 'button', text: all ? '收起' : `显示全部 ${machines.length} 台`, onclick: () => { all = !all; this.render(requests); } }),
        el('details', { open: phomesOpen, ontoggle: (e) => { phomesOpen = e.currentTarget.open; } },
          el('summary', { text: `PHome 传送点 ${phomes.length} 个` }),
          el('ul.phomes', {}, ...phomes.map((p) => el('li', {}, el('strong', { text: `/phome ${p.name}` }), el('span', { text: `${WORLDS[p.place.world]} ${written(p.place)}` }), el('small', { text: p.note }), button('quiet', '编辑', `编辑 PHome ${p.name}`, () => editPhome(p))))),
          button('btn', '登记 PHome', '登记 PHome', () => editPhome())),
      ].filter(Boolean));
    },
  };
}
