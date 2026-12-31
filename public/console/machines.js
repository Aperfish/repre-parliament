// Machines: what is registered, the zones many of them stand in, and the teleports (/phome) that lead there. What
// visitors sent in is judged here too, and listed in review.js.
import { el, emblem } from '../common.js';
import { icon } from '../items.js';
import { machineFields } from '../machine-form.js';
import { WORLDS, mapUrl, placeOf, readPlace, written } from '../place.js';
import { desk, request } from './desk.js';
import { attempt, button, chip, closeDialog, field, openDialog, textarea, toast, viewHead, when } from './ui.js';

const NEARBY = 48; // blocks within which two machines may be the same one
const STATUS = { on: '正常', repair: '维修中', off: '已停用' };
const FILTERS = { on: ['正常', (m) => m.status === 'on'], repair: ['维修中', (m) => m.status === 'repair'], off: ['已停用', (m) => m.status === 'off'], empty: ['没填产出', (m) => !m.items.length] };
const TABS = { list: '机器', zones: '区域', phomes: 'PHome' };

export function setupMachines({ box, go }) {
  const getState = () => desk.state;
  const zoneOf = (m) => getState().zones.find((z) => z.id === m.zoneId);
  const phomeOf = (m) => getState().phomes.find((p) => p.id === (zoneOf(m) ?? m).phomeId);
  const crest = (z, size) => { const faction = getState().factions.find((f) => f.id === z.factionId); return faction ? el('span.blazon', { vars: { size: `${size}px`, of: faction.color } }, emblem(faction)) : icon('', size); };

  function form(title, value, { save, extra, before = [], onsave }) {
    const fields = machineFields(value, { phomes: getState().phomes, zones: getState().zones, editor: true });
    openDialog(title, [...before, ...fields.nodes], { save, extra, onsave: async (f) => { const machine = fields.read(f); await onsave(machine); } }).classList.add('mform');
  }
  const add = (value = {}) => form('登记机器', value, { save: '登记', onsave: async (m) => { await request('POST', 'machines', m); toast(`已登记“${m.name}”`, { action: { label: '再登记一台', run: () => add({ zoneId: m.zoneId, phomeId: m.phomeId, builder: m.builder }) } }); } });
  const edit = (m) => form('编辑机器', m, {
    save: '保存', onsave: async (data) => { await request('PATCH', `machines/${m.id}`, data); toast('已保存'); },
    extra: button('btn.danger', '删除', `删除 ${m.name}`, () => { closeDialog(); remove(m); }),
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

  /* ---- Zones ---- */
  function editZone(zone) {
    const z = zone ?? { name: '', phomeId: '', factionId: '', guide: '' };
    const { phomes, factions } = getState();
    const guide = textarea('guide', z.guide, 3, 600, '例如：从南门进，左边是农场，右边是刷怪塔。');
    const now = el('div.crest-now');
    const whose = el('select', { name: 'factionId', onchange: () => now.replaceChildren(crest({ factionId: whose.value }, 40)) }, el('option', { value: '', text: '不用徽标' }), ...factions.map((f) => el('option', { value: f.id, text: f.name, selected: f.id === z.factionId })));
    now.append(crest(z, 40));
    openDialog(zone ? '编辑区域' : '新增区域', [
      el('p.note', { text: '一片地方有很多机器时用。里面的机器共用一个 PHome，登记时只填各自的坐标。' }),
      field('区域名称', el('input', { name: 'name', value: z.name, maxlength: 24, required: true, autocomplete: 'off', placeholder: '例如：安芸工业区' })),
      field('PHome', el('select', { name: 'phomeId', required: true }, el('option', { value: '', text: '请选择' }), ...phomes.map((p) => el('option', { value: p.id, text: `/phome ${p.name}`, selected: p.id === z.phomeId })))),
      el('div.row', {}, el('div.fit', {}, now), field('用哪个派系的徽标', whose)),
      field('区域说明，可以不填', guide, '公开显示在区域名称下面。'),
    ], {
      save: zone ? '保存' : '新增',
      extra: zone && button('btn.danger', '删除', `删除区域 ${z.name}`, async () => {
        const done = await attempt(() => request('DELETE', `zones/${z.id}`));
        if (!done) return;
        closeDialog();
        toast(`已删除区域“${z.name}”`, { action: { label: '撤销', run: () => attempt(() => request('POST', 'zones', done.removed)) } });
      }),
      onsave: async (f) => { await request(zone ? 'PATCH' : 'POST', zone ? `zones/${z.id}` : 'zones', Object.fromEntries(new FormData(f))); toast(zone ? '已保存' : `已新增区域“${f.name.value.trim()}”`); },
    });
  }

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
        closeDialog();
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

  /* ---- The lists ---- */
  const where = (m) => {
    const phome = phomeOf(m);
    const place = placeOf(m, phome);
    const zone = zoneOf(m);
    return el('span.spot', {}, zone ? `${zone.name}里${m.place ? '' : '，没填坐标'}` : phome ? `/phome ${phome.name}` : '没有 PHome', place && (!zone || m.place) && el('a', { href: mapUrl(place), target: '_blank', rel: 'noopener', title: '在 3D 地图上看', text: `${WORLDS[place.world]} ${written(place)}` }));
  };
  const about = (m, ...more) => [icon(m.items[0], 32), el('span.about', {}, el('strong', { text: m.name }), el('small', { text: m.items.join('、') || '还没填产出' }), ...more), where(m)];

  async function setStatus(m, select) {
    const done = await attempt(() => request('PATCH', `machines/${m.id}`, { status: select.value }));
    if (done) toast(`“${m.name}”改为${STATUS[select.value]}`, { action: { label: '撤销', run: () => attempt(() => request('PATCH', `machines/${m.id}`, { status: m.status })) } });
    else select.value = m.status;
  }
  const machineRow = (m) => el('li', { 'data-status': m.status }, ...about(m),
    el('select.state', { 'aria-label': `${m.name} 的状态`, 'data-key': `status-${m.id}`, onchange: (e) => setStatus(m, e.currentTarget) }, ...Object.entries(STATUS).map(([key, name]) => el('option', { value: key, text: name, selected: key === m.status }))),
    button('quiet', '编辑', `编辑 ${m.name}`, () => edit(m), `machine-${m.id}`));
  const zoneRow = (z) => el('li', {}, crest(z, 32),
    el('span.about', {}, el('strong', { text: z.name }), el('small', { text: `${getState().machines.filter((m) => m.zoneId === z.id).length} 台机器` })),
    el('span.spot', { text: `/phome ${getState().phomes.find((p) => p.id === z.phomeId)?.name}` }),
    button('quiet', '在这里登记机器', `在${z.name}登记机器`, () => add({ zoneId: z.id })), button('quiet', '编辑', `编辑区域 ${z.name}`, () => editZone(z), `zone-${z.id}`));
  const phomeRow = (p) => el('li', {}, icon('远程传送', 32), el('span.about', {}, el('strong', { text: p.name }), el('small', { text: p.note || `${getState().machines.filter((m) => phomeOf(m)?.id === p.id).length} 台机器从这里过去` })),
    el('span.spot', {}, el('a', { href: mapUrl(p.place), target: '_blank', rel: 'noopener', title: '在 3D 地图上看', text: `${WORLDS[p.place.world]} ${written(p.place)}` })), el('span'),
    button('quiet', '编辑', `编辑 PHome ${p.name}`, () => editPhome(p), `phome-${p.id}`));

  let tab = 'list';
  let only = '';
  const status = el('p');
  const tabs = el('div.chips.sub', { role: 'group', 'aria-label': '看什么' });
  const filters = el('div.chips', { role: 'group', 'aria-label': '只看一种状态' });
  const search = el('input', { type: 'search', placeholder: '筛选机器、产出、地点或建造者', 'aria-label': '筛选机器', autocomplete: 'off', spellcheck: 'false', oninput: () => drawList() });
  const list = el('ul.list.machines');
  const none = el('p.vacant');
  box.append(viewHead('机器点位', status, el('a.btn', { href: '/machines', target: '_blank', rel: 'noopener', text: '看机器页' }),
    button('btn', '登记 PHome', '登记 PHome', () => editPhome(), 'new-phome'), button('btn', '新增区域', '新增区域', () => editZone(), 'new-zone'), button('btn.primary', '登记机器', '登记机器', () => add(), 'new-machine')),
  el('div.tools', {}, tabs, search, filters), list, none);

  function drawList() {
    const { machines, zones, phomes } = getState();
    const s = search.value.trim().toLowerCase();
    const has = (...words) => words.some((word) => word?.toLowerCase().includes(s));
    const rows = tab === 'zones' ? zones.filter((z) => has(z.name)).map(zoneRow) : tab === 'phomes' ? phomes.filter((p) => has(p.name, p.note)).map(phomeRow)
      : machines.filter((m) => (!only || FILTERS[only][1](m)) && has(m.name, m.builder, zoneOf(m)?.name, phomeOf(m)?.name, ...m.items)).map(machineRow);
    list.dataset.kind = tab;
    list.replaceChildren(...rows);
    list.hidden = !rows.length;
    none.hidden = rows.length > 0;
    none.textContent = s || only ? `没有符合条件的${TABS[tab]}。` : { list: '还没有登记机器。', zones: '还没有区域。一片地方有很多机器时，新增一个区域，它们可以共用 PHome。', phomes: '还没有登记 PHome。' }[tab];
  }

  return {
    add, edit, editZone, editPhome, review, refuse, twin, about,
    overview: () => Object.entries(FILTERS).filter(([key]) => key !== 'on').map(([key, [name, test]]) => ({ key, name, count: getState().machines.filter(test).length })).filter((f) => f.count),
    /** `arg`: 'zones', 'phomes', or one of FILTERS. */
    render(arg) {
      const { machines, zones, phomes } = getState();
      tab = arg === 'zones' || arg === 'phomes' ? arg : 'list';
      only = arg in FILTERS ? arg : '';
      const empty = machines.filter(FILTERS.empty[1]).length;
      status.textContent = `${machines.length} 台，公开在“机器”页。${empty ? `有 ${empty} 台没填产出，按物品搜不到。` : ''}`;
      const counts = { list: machines.length, zones: zones.length, phomes: phomes.length };
      const to = (path) => () => go(path, { replace: true });
      tabs.replaceChildren(...Object.entries(TABS).map(([key, name]) => chip(name, counts[key], key === tab, to(key === 'list' ? 'machines' : `machines/${key}`), { 'data-key': `tab-${key}` })));
      filters.hidden = tab !== 'list';
      filters.replaceChildren(...Object.entries(FILTERS).map(([key, [name, test]]) => chip(name, machines.filter(test).length, key === only, to(key === only ? 'machines' : `machines/${key}`), { 'data-key': `only-${key}` })));
      drawList();
    },
  };
}
