// The page of the machines: what somebody wants, which machine makes it, and the one command that leads there.
import { createAtlas } from './atlas.js';
import { el } from './common.js';
import { icon, itemOf, ITEMS } from './items.js';
import { machineFields } from './machine-form.js';
import { WORLDS, mapUrl, way, written } from './place.js';
import { goodsOf, picture, register } from './register.js';

const $ = (id) => document.getElementById(id);
const state = JSON.parse($('state').textContent);
const { settings, phomes, places } = state;
const { machines, zones } = register(state);
const DRAFT = 'repre-machine';
const zoneById = new Map(zones.map((z) => [z.id, z]));
const spoken = (...parts) => parts.flat().filter(Boolean).join(' ').toLowerCase();
const words = new Map([
  ...machines.map((m) => [m.id, spoken(m.name, m.in?.name, m.phome?.name, m.builder, m.guide, WORLDS[m.place.world], m.items, m.items.flatMap((i) => itemOf(i).also))]),
  ...zones.map((z) => [z.id, spoken(z.name, z.phome.name, z.guide, WORLDS[z.place.world])]),
]);
const STATUS = { repair: '维修中', off: '已停用' };
const ITEM = '#item='; // a link to all that makes something
let wanted = ''; // an item chosen from the pictures
let picked = null;

/* ---- Taking a command into the game ---- */
let quiet;
function say(text, bad = false) {
  clearTimeout(quiet);
  $('said').textContent = text;
  $('said').classList.toggle('bad', bad);
  $('said').hidden = false;
  quiet = setTimeout(() => { $('said').hidden = true; }, 4200);
}
async function toClipboard(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* an older browser, or not allowed */ }
  const box = el('textarea', { readonly: true });
  box.value = text;
  document.body.append(box);
  box.select();
  try { return document.execCommand('copy'); } catch { return false; } finally { box.remove(); }
}
async function copy(text, node, done) {
  if (!(await toClipboard(text))) { say(`没能复制，请自己输入：${text}`, true); return; }
  say(done);
  node.classList.add('done');
  const label = node.querySelector('.act') ?? node;
  label.textContent = '已复制';
  setTimeout(() => { node.classList.remove('done'); label.textContent = '复制'; }, 2400);
}

/* ---- One machine ---- */
/** What to do after the teleport, in one sentence. */
function walk({ phome, own, in: zone }) {
  if (zone && !own) return `在${zone.name}里，具体位置还没登记。`;
  if (!phome) return '没有传送点，要按坐标自己走过去。';
  if (!own) return '落地就在机器旁边。';
  const route = way(phome.place, own);
  if (!route) return `先传送到${WORLDS[phome.place.world]}，再去${WORLDS[own.world]}的 X ${own.x}　Y ${own.y}　Z ${own.z}。`;
  return route.text ? `落地后${route.text}。` : '落地就在机器旁边。';
}
function compass({ phome, own }) {
  const route = phome && own && way(phome.place, own);
  return route?.turn != null && el('i.compass', { 'aria-hidden': 'true', vars: { turn: `${Math.round(route.turn)}deg` } });
}
function commandOf({ phome, place }) {
  const command = phome ? `/phome ${phome.name}` : written(place);
  const key = el('button.key', { type: 'button', 'aria-label': `复制 ${command}`, onclick: () => copy(command, key, phome ? '已复制。到游戏里按 T，粘贴，回车，就传送过去了。' : '已复制坐标。') },
    el('code', { text: phome ? command : `X ${place.x}　Y ${place.y}　Z ${place.z}` }), el('span.act', { text: '复制' }));
  return key;
}
/** To the server's own map, and a link to send to others. */
const doors = (one, ...more) => el('div.doors', {},
  el('a.btn', { href: mapUrl(one.place), target: '_blank', rel: 'noopener', text: '看 3D 实景', onclick: (e) => {
    if (!matchMedia('(min-width: 1000px)').matches || e.ctrlKey || e.metaKey || e.shiftKey) return; // on small screens it opens by itself
    e.preventDefault();
    atlas.dive(one);
  } }),
  el('button.btn', { type: 'button', text: '复制链接', onclick: async () => { const url = `${location.origin}/machines#${one.id}`; if (await toClipboard(url)) say(`已复制链接，发给别人，打开就是${one.zone ? '这个区域' : '这台机器'}。`); else say(`没能复制，地址是 ${url}`, true); } }), ...more);
function row(m) {
  const spot = el('button.link', { type: 'button', onclick: () => copy(written(m.place), spot, '已复制坐标。') }, el('span.act', { text: '复制' }));
  const command = m.in && `/phome ${m.phome.name}`; // the zone's own bar stands above, but maybe out of sight
  const again = command && el('button.btn', { type: 'button', text: '复制传送指令', onclick: async () => { if (await toClipboard(command)) say(`已复制 ${command}。到游戏里按 T，粘贴，回车。`); else say(`没能复制，请自己输入：${command}`, true); } });
  const details = el('div.details', { id: `d-${m.id}` },
    m.guide && el('div.how', {}, el('h3', { text: '怎么用' }), el('p', { text: m.guide })),
    el('dl', {},
      el('dt', { text: '位置' }), el('dd', {}, `${WORLDS[m.place.world]}　X ${m.place.x}　Y ${m.place.y}　Z ${m.place.z}`, m.phome && spot),
      m.builder && el('dt', { text: '建造' }), m.builder && el('dd', { text: m.builder })),
    doors(m, m.in && again));
  return el('li.machine', { id: `m-${m.id}`, 'data-status': m.status },
    el('button.who', { type: 'button', 'aria-expanded': 'false', 'aria-controls': `d-${m.id}`, onclick: () => pick(m.id === picked ? null : m.id) },
      el('span.tile', {}, icon(m.items[0], 32)),
      el('span.what', {}, el('strong', {}, m.name, STATUS[m.status] && el('em', { text: STATUS[m.status] })),
        el('span.makes', {}, ...(m.items.length ? m.items.map((item) => el('span', {}, icon(item, 16), item)) : ['还没填产出']))),
      !m.in && el('span.world', { text: WORLDS[m.place.world] }), el('i.sign', { 'aria-hidden': 'true' })),
    !m.in && commandOf(m), el('p.walk', {}, compass(m), walk(m)), details);
}
const rows = new Map(machines.map((m) => [m.id, row(m)]));

/* ---- A zone: one teleport, and the machines around it ---- */
const FEW = 5; // machines of a zone shown before the rest is asked for
const lists = new Map();
function block(z) {
  const inside = machines.filter((m) => m.in === z).length;
  lists.set(z.id, el('ol.machines'));
  const node = el('li.zone', { id: `m-${z.id}`, vars: z.faction ? { tint: z.faction.color } : {} },
    el('button.who', { type: 'button', title: '在地图上看', onclick: () => pick(z.id) },
      el('span.tile', {}, picture(z, 44)),
      el('span.what', {}, el('strong', { text: z.name }), el('span.makes', { text: inside ? `区域，里面有 ${inside} 台机器` : '区域，里面的机器还没登记' })),
      el('span.world', { text: WORLDS[z.place.world] })),
    commandOf(z), z.guide && el('p.walk', { text: z.guide }), lists.get(z.id),
    el('button.rest', { type: 'button', hidden: true, onclick: () => { node.classList.add('whole'); search(); } }),
    doors(z, el('button.btn.report', { type: 'button', text: '登记里面的机器', onclick: () => openForm({ zoneId: z.id }) })));
  return node;
}
for (const z of zones) rows.set(z.id, block(z));
/** Coming from the home page, the map begins with what was to be seen on the one there, and the address may be on the note. */
function handedOver() {
  try {
    const { at, goal, ...view } = JSON.parse(sessionStorage.getItem('repre-view'));
    sessionStorage.removeItem('repre-view');
    if (Date.now() - at > 20_000) return null;
    if (goal) history.replaceState(null, '', goal);
    return view;
  } catch { return null; }
}
const before = document.prerendering ? null : handedOver();
const atlas = createAtlas($('atlas'), { places, all: [...zones, ...machines], picture, onpick: (id) => pick(id, true), from: before });

/** Opens one machine in the list and shows it on the map; from the map, the list also moves to it. */
function pick(id, fromMap = false) {
  picked = id;
  for (const [key, node] of rows) { node.classList.toggle('open', key === id); if (!zoneById.has(key)) node.querySelector('.who').setAttribute('aria-expanded', String(key === id)); }
  history.replaceState(null, '', id ? `#${id}` : location.pathname);
  atlas.pick(id);
  if (fromMap && rows.has(id) && !rows.get(id).isConnected) { rows.get(machines.find((m) => m.id === id)?.in?.id)?.classList.add('whole'); search(); } // folded away in its zone
  if (fromMap && rows.has(id)) rows.get(id).scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

/* ---- Finding ---- */
const goods = new Map();
const FIRST = 14; // pictures shown before the rest is asked for; small screens scroll through all of them
function drawGoods() {
  for (const name of goodsOf(machines)) goods.set(name, el('button', { type: 'button', 'aria-pressed': 'false', onclick: () => want(name) }, icon(name, 24), name));
  const rest = el('button.rest', { type: 'button', text: `全部 ${goods.size} 种`, onclick: () => $('goods').classList.remove('short') });
  $('goods').replaceChildren(...goods.values(), rest);
  $('goods').classList.toggle('short', goods.size > FIRST + 2);
  $('goods').hidden = !goods.size;
}
function want(name) {
  wanted = wanted === name ? '' : name;
  $('seek').value = '';
  const found = search();
  if (wanted && found.length === 1) pick(found[0].id);
}
function search() {
  if (location.hash.startsWith(ITEM) && wanted !== itemAsked()) history.replaceState(null, '', location.pathname);
  const asked = $('seek').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const found = machines.filter((m) => (wanted ? m.items.includes(wanted) : asked.every((word) => words.get(m.id).includes(word))));
  // What works comes before what does not.
  found.sort((a, b) => Object.keys(STATUS).indexOf(a.status) - Object.keys(STATUS).indexOf(b.status));
  for (const [name, node] of goods) node.setAttribute('aria-pressed', String(name === wanted));
  const what = wanted || $('seek').value.trim();
  const open = zones.filter((z) => !what || found.some((m) => m.in === z) || (asked.length > 0 && asked.every((word) => words.get(z.id).includes(word))));
  if (picked && ![...found, ...open].some((one) => one.id === picked)) pick(null);
  for (const z of open) {
    const mine = found.filter((m) => m.in === z);
    const node = rows.get(z.id);
    const few = !what && mine.length > FEW + 1 && !node.classList.contains('whole');
    lists.get(z.id).replaceChildren(...(few ? mine.slice(0, FEW) : mine).map((m) => rows.get(m.id)));
    const rest = node.querySelector('.rest');
    rest.hidden = !few;
    rest.textContent = `显示全部 ${mine.length} 台`;
  }
  // A zone nobody has described yet does not stand in front of machines that can be used.
  const known = open.filter((z) => found.some((m) => m.in === z));
  $('list').replaceChildren(...[...known, ...found.filter((m) => !m.in), ...open.filter((z) => !known.includes(z))].map((one) => rows.get(one.id)));
  $('tally').replaceChildren(...(found.length || open.length || !machines.length
    ? [machines.length || zones.length ? what ? `“${what}”有 ${found.length} 台` : `一共 ${found.length} 台${zones.length ? `，${zones.length} 个区域` : ''}，点一台看怎么用` : '还没有登记机器。知道哪里有，可以来登记第一台。']
    : [`没有机器跟“${what}”有关。换个词试试，或者`, el('button.link', { type: 'button', text: '登记一台', onclick: () => openForm(ITEMS.some((i) => i.name === what) ? { items: [what] } : undefined) })]));
  atlas.show([...open, ...found]);
  return found;
}
$('seek').addEventListener('input', () => { wanted = ''; search(); });
$('seek').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { const [first] = search(); if (first) pick(first.id, true); } });

/* ---- Sending one in ---- */
let account = null;
const dialog = $('dialog');
const draft = { get: () => { try { return JSON.parse(sessionStorage.getItem(DRAFT)); } catch { return null; } }, set: (v) => { try { if (v) sessionStorage.setItem(DRAFT, JSON.stringify(v)); else sessionStorage.removeItem(DRAFT); } catch { /* it is only lost */ } } };
async function request(method, body) {
  let res;
  try { res = await fetch('/api/account/machine', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Error('连不上服务器，请检查网络后重试。'); }
  const data = await res.json().catch(() => ({ error: `服务器返回了意外的内容（${res.status}）` }));
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  account = data;
  drawMine();
}
function signIn(machine) {
  draft.set(machine);
  dialog.close();
  dispatchEvent(new CustomEvent('login', { detail: '登录后就能提交，刚才填的已经留着。' }));
}
function openForm(value = draft.get() ?? {}) {
  const fields = machineFields(value, { phomes, zones });
  const error = el('p.error', { role: 'alert', hidden: true });
  const send = el('button.btn.primary', { text: '提交申请' });
  const more = el('button.btn', { value: 'more', text: '提交，再登记一台' });
  const form = el('form.mform', {}, ...fields.nodes, error, el('div.form-foot', {}, el('p.note', { text: account?.signedIn ? '管理员看过以后公开。' : '提交前要用博客账号登录，填的内容会留着。' }), more, send));
  const refuse = (problem) => { error.textContent = problem.message; error.hidden = false; error.scrollIntoView({ block: 'nearest' }); };
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.hidden = true;
    let machine;
    try { machine = fields.read(form); } catch (problem) { refuse(problem); return; }
    if (!account?.signedIn) { signIn(machine); return; }
    send.disabled = more.disabled = true;
    try {
      await request('POST', machine);
      draft.set(null);
      if (e.submitter === more) { // the next one is probably close by, and by the same people
        openForm({ zoneId: machine.zoneId, phomeId: machine.phomeId, builder: machine.builder });
        dialog.querySelector('form').prepend(el('p.done', { role: 'status', text: `“${machine.name}”已提交。接着填下一台。` }));
        dialog.scrollTop = 0;
        return;
      }
      dialog.close();
      say(`“${machine.name}”已提交，管理员看过以后就会出现在这里。`);
      $('mine').scrollIntoView({ block: 'nearest' });
    } catch (problem) { if (problem.status === 401) signIn(machine); else refuse(problem); } finally { send.disabled = more.disabled = false; }
  });
  dialog.replaceChildren(el('header', {}, el('h2', { id: 'form-title', text: '登记一台机器' }), el('button.form-close', { type: 'button', 'aria-label': '关闭', text: '×', onclick: () => dialog.close() })), form);
  if (!dialog.open) dialog.showModal();
  form.name.focus();
}
$('add').addEventListener('click', () => openForm());

const TOLD = { pending: '待审核', approved: '已通过', rejected: '没有通过' };
function drawMine() {
  const mine = account?.machines ?? [];
  $('mine').hidden = !mine.length;
  $('mine').replaceChildren(el('h2', { id: 'mine-title', text: '我提交的机器' }), el('ul', {}, ...mine.map((r) => {
    const back = el('button.link', { type: 'button', text: '取消', 'aria-label': `取消“${r.name}”的申请`, onclick: async () => { back.disabled = true; try { await request('DELETE', { id: r.id }); say('已取消申请。'); } catch (problem) { say(problem.message, true); back.disabled = false; } } });
    return el('li', { 'data-status': r.status }, el('strong', { text: r.name }), el('em', { text: TOLD[r.status] }), r.reason && el('span', { text: `理由：${r.reason}` }),
      r.status === 'pending' ? back : rows.has(r.machineId) && el('button.link', { type: 'button', text: '查看', onclick: () => { wanted = ''; $('seek').value = ''; search(); pick(r.machineId, true); } }));
  })));
}
addEventListener('account', ({ detail }) => { account = detail; $('add').hidden = !detail.enabled; drawMine(); });

/* ---- Start ---- */
$('footing').textContent = `/phome 是小镇的公共传送点，只有${settings.town ? `${settings.town}的` : ''}镇民能用。海岸线、地标和 3D 地图来自服务器官网。物品图标来自 Minecraft Wiki，版权归 Mojang。`;
drawGoods();
wanted = itemAsked();
const found = search();
if (wanted && found.length === 1) pick(found[0].id);
const waiting = draft.get();
if (location.hash === '#account' && waiting) { // back from signing in, with something to send
  history.replaceState(null, '', location.pathname);
  addEventListener('account', () => openForm(waiting), { once: true });
}
function itemAsked() { let name = ''; try { name = decodeURIComponent(location.hash.split(ITEM)[1] ?? ''); } catch { /* cut short on the way */ } return goods.has(name) ? name : ''; }
/** To what the address names. */
function follow() { const id = location.hash.slice(1); if (rows.has(id) && id !== picked) { if (!rows.get(id).isConnected) { wanted = ''; $('seek').value = ''; search(); } pick(id, true); } }
const heed = () => { const name = itemAsked(); if (name && name !== wanted) want(name); else follow(); };
addEventListener('hashchange', heed);
follow();
// Made ready in advance, the page learns only when it is shown where one comes from and what one is looking for.
if (document.prerendering) document.addEventListener('prerenderingchange', () => { const view = handedOver(); if (view) atlas.take(view); heed(); }, { once: true });
