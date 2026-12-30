// The fields of one machine: in the visitors' application and in the console, so both are filled in the same way.
import { el } from './common.js';
import { ITEMS, guess, icon, itemOf } from './items.js';
import { WORLDS, mapUrl, placeOf, readPlace, way, written } from './place.js';

const MAX_ITEMS = 12;
const SHOWN = 60; // found items at once; who sees more than that types another letter
const COMMON = ['铁锭', '火药', '沙子', '金粒', '经验', '甘蔗', '骨头', '黑曜石'];
const field = (label, control, note) => el('label', {}, el('span.label', { text: label }), control, note && el('span.note', { text: note }));

function itemPicker(chosen) {
  const list = el('div.chosen');
  const typed = el('input', { type: 'text', maxlength: 30, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'done', placeholder: '搜索物品，例如 铁锭、混凝土、tnt' });
  const told = el('p.note', { 'aria-live': 'polite' });
  const offers = el('div.offers', { role: 'group', 'aria-label': '可以选的产出' });
  const add = (name) => {
    const s = name.trim();
    if (s && !chosen.includes(s) && chosen.length < MAX_ITEMS) chosen.push(s);
    typed.value = '';
    draw();
    typed.focus();
  };
  function draw() {
    list.replaceChildren(...chosen.map((name) => el('button', { type: 'button', 'aria-label': `去掉 ${name}`, title: '点一下去掉', onclick: () => { chosen.splice(chosen.indexOf(name), 1); draw(); typed.focus(); } }, icon(name, 20), name, el('i', { 'aria-hidden': 'true', text: '×' }))));
    list.hidden = !chosen.length;
    const s = typed.value.trim();
    const all = (s ? guess(s) : COMMON.map(itemOf)).filter((item) => !chosen.includes(item.name));
    const found = all.slice(0, SHOWN);
    offers.scrollTop = 0;
    told.textContent = !s ? `可以搜全部 ${ITEMS.length} 种物品，点一下添加。` : all.length > SHOWN ? `找到 ${all.length} 种，先显示 ${SHOWN} 种，再多打几个字。` : all.length ? `找到 ${all.length} 种，回车添加第一种。` : '没有这种物品，可以照你写的添加。';
    offers.replaceChildren(...found.map((item) => el('button', { type: 'button', onclick: () => add(item.name) }, icon(item.name, 20), item.name)),
      ...(s && !found.some((item) => item.name === s) && !chosen.includes(s) ? [el('button.own', { type: 'button', onclick: () => add(s), text: `添加“${s}”` })] : []));
  }
  typed.addEventListener('input', draw);
  typed.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing) return;
    e.preventDefault(); // it must not send the form
    offers.querySelector('button')?.click();
  });
  draw();
  const node = el('div.picker', {}, el('label', {}, el('span.label', { text: '产出什么' }), typed), list, told, offers);
  return { node, finish: () => { if (typed.value.trim()) add(typed.value); } }; // a word typed but not added counts too
}

/**
 * `value` is a machine or part of one. `nodes` go into a form; `read()` gives the machine as the server takes it and
 * throws with a sentence for the person when the coordinates cannot be made out. In a zone the teleport is the zone's,
 * and what is asked for is where in it the machine stands.
 */
export function machineFields(value, { phomes, zones, editor = false }) {
  const items = [...(value.items ?? [])];
  const picker = itemPicker(items);
  const phome = el('select', { name: 'phomeId' },
    el('option', { value: '', text: phomes.length ? '没有，只能按坐标走' : '还没有登记 PHome' }),
    ...phomes.map((p) => el('option', { value: p.id, text: `/phome ${p.name}`, selected: p.id === value.phomeId })));
  const zone = el('select', { name: 'zoneId' }, el('option', { value: '', text: '不在区域里，单独一台' }), ...zones.map((z) => el('option', { value: z.id, text: z.name, selected: z.id === value.zoneId })));
  const inZone = () => zones.find((z) => z.id === zone.value);
  const byItself = field('从哪个 PHome 过去', phome);
  const typed = el('input', { name: 'place', type: 'text', value: value.place ? written(value.place) : '', autocomplete: 'off', spellcheck: 'false', placeholder: 'X Y Z，或直接粘贴' });
  const world = el('select', { name: 'world', 'aria-label': '哪个世界' }, ...Object.entries(WORLDS).map(([key, name]) => el('option', { value: key, text: name, selected: key === value.place?.world })));
  const told = el('p.told', { 'aria-live': 'polite' });
  const map = el('a', { target: '_blank', rel: 'noopener' });
  const lead = () => phomes.find((p) => p.id === (inZone()?.phomeId ?? phome.value));
  const read = () => { const place = readPlace(typed.value); return place && { world: world.value, ...place }; };
  const tell = () => {
    const s = typed.value.trim();
    const found = read();
    if (found) world.value = found.world;
    told.classList.toggle('bad', Boolean(s && !found));
    const from = lead()?.place;
    if (s && !found) told.textContent = '没认出来。需要 X、Y、Z 三个数字，例如 -20249 -14 3911。';
    else if (!found && inZone()) told.textContent = `在机器旁边按 F3+C，再粘贴到这里，别人才知道它在${inZone().name}里的哪个位置。`;
    else if (!found) told.textContent = lead() ? '机器就在传送点旁边的话，坐标可以不填。' : '在机器旁边按 F3+C，再粘贴到这里，世界和坐标会自动填好。';
    else {
      const walk = from && way(from, found);
      told.textContent = `${WORLDS[found.world]}，X ${found.x}　Y ${found.y}　Z ${found.z}${walk ? `。${walk.text ? `从传送点${walk.text}` : '就在传送点旁边'}` : ''}`;
    }
    map.href = mapUrl(found ?? placeOf({}, lead()) ?? { world: world.value, x: 0, y: 64, z: 0 });
    map.textContent = found ? '在 3D 地图上核对' : '从 3D 地图上找';
  };
  typed.addEventListener('input', () => { const found = readPlace(typed.value); if (found?.world) world.value = found.world; tell(); });
  phome.addEventListener('change', tell);
  const settle = () => {
    byItself.hidden = Boolean(inZone());
    if (inZone() && !typed.value.trim()) world.value = lead().place.world;
    tell();
  };
  zone.addEventListener('change', settle);
  world.addEventListener('change', () => {
    const found = readPlace(typed.value);
    if (found) typed.value = written(found); // chosen by hand, it counts for more than the world in the pasted text
    tell();
  });
  const area = (name, rows, max, placeholder) => { const t = el('textarea', { name, rows, maxlength: max, placeholder }); t.value = value[name] ?? ''; return t; };
  settle();
  return {
    nodes: [
      zones.length > 0 && field('在哪个区域', zone, '一片地方有很多机器的，选区域，再填各自的坐标。'),
      field('机器叫什么', el('input', { name: 'name', type: 'text', value: value.name ?? '', maxlength: 24, required: true, autocomplete: 'off', placeholder: '例如：刷沙机' })),
      picker.node,
      byItself,
      el('div.where', {}, field('坐标', typed), world, told, el('p.note', {}, map, '　在地图里把机器移到画面中间，复制网址粘贴过来也行。')),
      field('怎么用，注意什么（可以不填）', area('guide', 3, 600, '例如：拉下门口的拉杆开机，用完记得关。')),
      field('谁建的（可以不填）', el('input', { name: 'builder', type: 'text', value: value.builder ?? '', maxlength: 60, autocomplete: 'off' })),
      editor && field('状态', el('select', { name: 'status' }, ...[['on', '正常'], ['repair', '维修中'], ['off', '已停用']].map(([key, name]) => el('option', { value: key, text: name, selected: key === value.status })))),
    ].filter(Boolean),
    read(form) {
      picker.finish();
      const place = read();
      if (typed.value.trim() && !place) { typed.focus(); throw new Error('坐标没认出来，请改一下，或者清空。'); }
      if (!place && inZone() && !editor) { typed.focus(); throw new Error(`请填上坐标，不然别人不知道它在${inZone().name}里的哪个位置。`); }
      if (!place && !phome.value && !inZone()) { phome.focus(); throw new Error('请选一个 PHome，或者填上坐标，不然别人找不到。'); }
      return { name: form.name.value.trim(), items, zoneId: zone.value || null, phomeId: inZone() ? null : phome.value || null, place, guide: form.guide.value, builder: form.builder.value, ...(editor && { status: form.status.value }) };
    },
  };
}
