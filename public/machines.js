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
const routeTo = ({ phome, own }) => (phome && own ? way(phome.place, own) : null);
const compass = (route) => route?.turn != null && el('i.compass', { 'aria-hidden': 'true', vars: { turn: `${Math.round(route.turn)}deg` } });
function commandOf({ phome, place }) {
  const command = phome ? `/phome ${phome.name}` : written(place);
  const key = el('button.key', { type: 'button', 'aria-label': `复制 ${command}`, onclick: () => copy(command, key, phome ? '已复制。到游戏里按 T，粘贴，回车，就传送过去了。' : '已复制坐标。') },
    el('code', { text: phome ? command : `X ${place.x}　Y ${place.y}　Z ${place.z}` }), el('span.act', { text: '复制' }));
  return key;
}
/** To the server's own map, and a link to send to others. */
const doors = (one, ...more) => el('div.doors', {},
  el('a.btn', { href: mapUrl(one.place), target: '_blank', rel: 'noopener', text: '看 3D 实景', onclick: (e) => {
    if (!wide.matches || e.ctrlKey || e.metaKey || e.shiftKey) return; // on small screens it opens by itself
    e.preventDefault();
    atlas.dive(one);
  } }),
  el('button.btn', { type: 'button', text: '复制链接', onclick: async () => { const url = `${location.origin}/machines#${one.id}`; if (await toClipboard(url)) say(`已复制链接，发给别人，打开就是${one.zone ? '这个区域' : '这台机器'}。`); else say(`没能复制，地址是 ${url}`, true); } }), ...more);

/* ---- The list ---- */
/** At the end of a line: how far to go after the teleport, or in which world it is. */
function far(m) {
  if (!m.in || (m.own && m.own.world !== m.phome.place.world)) return el('span.far', { text: WORLDS[m.place.world] });
  const route = routeTo(m);
  return el('span.far', {}, compass(route), !route ? '未登记位置' : route.turn == null ? '就在旁边' : `${Math.round(Math.hypot(m.own.x - m.phome.place.x, m.own.z - m.phome.place.z))} 格`);
}
const row = (m) => el('li.machine', { id: `m-${m.id}`, 'data-status': m.status },
  el('button.who', { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'card', onclick: () => pick(m.id === picked ? null : m.id) },
    el('span.tile', {}, icon(m.items[0], 24)),
    el('span.what', {}, el('strong', {}, m.name, STATUS[m.status] && el('em.tag', { text: STATUS[m.status] })), el('small', { text: m.items.join('、') || '还没填产出' })),
    far(m)));
const rows = new Map(machines.map((m) => [m.id, row(m)]));
/** A zone: one teleport, and the machines around it. */
const lists = new Map();
for (const z of zones) {
  const inside = machines.filter((m) => m.in === z).length;
  const command = `/phome ${z.phome.name}`;
  const take = el('button.take', { type: 'button', 'aria-label': `复制 ${command}`, title: command, onclick: () => copy(command, take, '已复制。到游戏里按 T，粘贴，回车，就传送过去了。') }, el('span.act', { text: '复制' }));
  lists.set(z.id, el('ol.machines'));
  rows.set(z.id, el('li.zone', { id: `m-${z.id}`, vars: z.faction ? { tint: z.faction.color } : {} },
    el('div.zone-head', {}, el('button.who', { type: 'button', 'aria-expanded': 'false', 'aria-controls': 'card', onclick: () => pick(z.id === picked ? null : z.id) },
      el('span.tile', {}, picture(z, 32)), el('span.what', {}, el('strong', { text: `${z.name}　${inside} 台` }), el('small', { text: command }))), take),
    lists.get(z.id)));
}

/* ---- The windows ---- */
const wide = matchMedia('(min-width: 1000px)'); // or else the list is a sheet, and the chosen machine comes in from below
const still = matchMedia('(prefers-reduced-motion: reduce)');
const [ARRIVAL, UNFOLD] = [940, 460]; // ms until one page has turned into the other, and a window takes to open
const room = $('room');
const [dock, card, body] = [$('dock'), $('card'), $('card-body')];
let folded = false;
/** How much of the map lies under them: left, top, right, bottom. */
function free([w, h]) {
  if (!wide.matches) return [0, 0, 0, card.hidden ? 0 : Math.max(0, card.offsetHeight - (innerHeight - $('atlas').getBoundingClientRect().top - h - parseFloat(getComputedStyle(card).bottom)))];
  return [folded ? 0 : dock.offsetLeft + dock.offsetWidth, 0, card.hidden ? 0 : w - card.offsetLeft, 0];
}
function fold(on) {
  folded = on;
  room.classList.toggle('folded', on);
  dock.inert = on;
  $(on ? 'unfold' : 'fold').focus({ preventScroll: true });
  atlas.settle();
  setTimeout(() => atlas.settle(), UNFOLD + 40);
}
$('fold').addEventListener('click', () => fold(true));
$('unfold').addEventListener('click', () => fold(false));

let runs = [];
const EDGE = 'cubic-bezier(.4, 0, .1, 1)';
/** Uncovers the window from the side of the map, or covers it: a frame moves one way and what is in it the other, so that nothing has to be painted again. */
function slide(open, delay = 0) {
  for (const run of runs) run.cancel();
  runs = [];
  if (still.matches) return Promise.resolve(true);
  const timing = { duration: open ? UNFOLD : 240, delay, easing: EDGE, fill: 'both', direction: open ? 'normal' : 'reverse' };
  runs = wide.matches
    ? [card.animate({ transform: ['translateX(-100%)', 'translateX(0)'] }, timing), $('card-in').animate({ transform: ['translateX(100%)', 'translateX(0)'] }, timing), card.lastElementChild.animate({ opacity: [1, 1, 0] }, { ...timing, easing: 'linear', fill: 'forwards' })]
    : [card.animate({ transform: ['translateY(101%)', 'translateY(0)'] }, timing)];
  const mine = runs;
  return Promise.all(mine.map((run) => run.finished)).then(() => { if (open) for (const run of mine) run.cancel(); return true; }, () => false);
}
/** What there is to know of one machine or zone. */
function details(one) {
  const { phome, place, zone, guide, builder, items } = one;
  const spot = el('button.link', { type: 'button', onclick: () => copy(written(place), spot, '已复制坐标。') }, el('span.act', { text: '复制' }));
  const near = atlas.near(one.id);
  return [
    !zone && items.length > 0 && el('ul.makes', {}, ...items.map((item) => el('li', {}, icon(item, 24), item))),
    commandOf(one),
    !zone && el('p.walk', {}, compass(routeTo(one)), walk(one)),
    guide && el('div.how', {}, el('h3', { text: '怎么用' }), el('p', { text: guide })),
    el('dl', {},
      el('dt', { text: '位置' }), el('dd', {}, `X ${place.x}　Y ${place.y}　Z ${place.z}`, phome && spot),
      one.in && el('dt', { text: '区域' }), one.in && el('dd', {}, el('button.link.only', { type: 'button', text: one.in.name, onclick: () => pick(one.in.id, true) })),
      builder && el('dt', { text: '建造' }), builder && el('dd', { text: builder })),
    near.length > 0 && el('div.near', {}, el('h3', { text: zone ? '离这里最近的其他机器' : '离它最近的机器' }), el('ul', {}, ...near.map((o) => el('li', {}, el('button', { type: 'button', onclick: () => pick(o.id, true) }, el('span', { text: o.name }), el('b', { text: `${o.far} 格` })))))),
    doors(one, zone && el('button.btn', { type: 'button', text: '登记里面的机器', onclick: () => openForm({ zoneId: one.id }) })),
  ].filter(Boolean);
}
/** Shows this one in the window, which opens if it is not there yet. */
function tell(one, delay) {
  const there = !card.hidden && room.classList.contains('told');
  const before = card.offsetHeight;
  const status = STATUS[one.status];
  $('card-head').replaceChildren(el('span.tile', {}, picture(one, one.zone ? 38 : 32)),
    el('div', {}, el('h2', { text: one.name }), el('p', {}, status && el('em.tag', { text: status }), one.zone ? `区域，里面有 ${machines.filter((m) => m.in === one).length} 台机器` : WORLDS[one.place.world])),
    el('button.close', { type: 'button', 'aria-label': '关闭', text: '×', onclick: () => pick(null) }));
  card.dataset.status = one.status ?? 'on';
  body.replaceChildren(...details(one));
  body.scrollTop = 0;
  card.hidden = false;
  room.classList.add('told');
  if (!there) slide(true, delay);
  if (still.matches) return;
  const after = card.offsetHeight;
  if (there && before && before !== after) $('card-in').firstElementChild.animate({ transform: [`scaleY(${before / after})`, 'scaleY(1)'] }, { duration: 320, easing: EDGE });
  // One after another, from where the window opens.
  [...$('card-head').children, ...body.children].forEach((node, i) => node.animate({ opacity: [0, 1], transform: ['translateX(-12px)', 'translateX(0)'] }, { duration: 260, delay: delay + (there ? 0 : 170) + i * 26, easing: 'cubic-bezier(.2, .7, .2, 1)', fill: 'backwards' }));
}
function hush() {
  if (!room.classList.contains('told')) return;
  room.classList.remove('told');
  if (card.contains(document.activeElement)) (rows.get(picked)?.querySelector('.who') ?? $('seek')).focus({ preventScroll: true });
  slide(false).then((done) => { if (!done || room.classList.contains('told')) return; card.hidden = true; for (const run of runs) run.cancel(); atlas.settle(); });
}

/** Coming from the home page, the map begins with what was to be seen on the one there, each spot in its place on the screen. The address may be on the note. */
function handedOver(name = 'repre-view') {
  try {
    const { at, goal, middle: [x, y], ...view } = JSON.parse(sessionStorage.getItem(name));
    sessionStorage.removeItem(name);
    if (Date.now() - at > 20_000) return null;
    if (goal) history.replaceState(null, '', goal);
    const box = $('atlas').getBoundingClientRect();
    return { ...view, x: view.x + (box.left + box.width / 2 - x) / view.s, z: view.z + (box.top + box.height / 2 - y) / view.s };
  } catch { return null; }
}
const before = handedOver(document.prerendering ? 'repre-ahead' : 'repre-view'); // made ready in advance, it draws what will most likely be seen first
let ready = before && !document.prerendering ? performance.now() + ARRIVAL : 0; // nothing opens while one page still turns into the other
const atlas = createAtlas($('atlas'), { places, all: [...zones, ...machines], picture, onpick: (id) => pick(id, true), free, windows: () => [...(wide.matches ? [dock] : []), card].filter((node) => !node.hidden && !node.inert), from: before });
wide.addEventListener('change', () => { for (const run of runs) run.cancel(); if (!wide.matches && folded) fold(false); atlas.settle(); });

/** Opens one machine or zone and shows it on the map; from the map, the list also moves to it. */
function pick(id, fromMap = false) {
  if (!id) hush();
  picked = id;
  for (const [key, node] of rows) { node.classList.toggle('open', key === id); node.querySelector('.who').setAttribute('aria-expanded', String(key === id)); }
  history.replaceState(null, '', id ? `#${id}` : location.pathname);
  const one = zoneById.get(id) ?? machines.find((m) => m.id === id);
  if (one) tell(one, Math.max(0, ready - performance.now()));
  atlas.settle();
  atlas.pick(id);
  setTimeout(() => atlas.settle(), UNFOLD + 40); // the tools have moved aside
  if (!one) return;
  if (wide.matches ? fromMap : false) rows.get(id).scrollIntoView({ block: 'nearest', behavior: still.matches ? 'instant' : 'smooth' });
  if (!wide.matches && scrollY > 0) scrollTo({ top: 0, behavior: still.matches ? 'instant' : 'smooth' }); // to the map
}
addEventListener('keydown', (e) => { if (e.key === 'Escape' && picked && !dialog.open && !document.querySelector('dialog[open], .deep')) pick(null); });

/* ---- Finding ---- */
const goods = new Map();
const FIRST = 6; // things shown before the rest is asked for; small screens scroll through all of them
function drawGoods() {
  for (const name of goodsOf(machines)) goods.set(name, el('button', { type: 'button', 'aria-pressed': 'false', onclick: () => want(name) }, icon(name, 24), name));
  const rest = el('button.rest', { type: 'button', 'aria-expanded': 'false', text: `全部 ${goods.size} 种`, onclick: () => { const all = !$('goods').classList.toggle('short'); rest.textContent = all ? '收起' : `全部 ${goods.size} 种`; rest.setAttribute('aria-expanded', String(all)); } });
  $('goods').replaceChildren(...goods.values(), rest);
  rest.hidden = goods.size <= FIRST + 1;
  $('goods').classList.toggle('short', !rest.hidden);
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
  for (const z of open) lists.get(z.id).replaceChildren(...found.filter((m) => m.in === z).map((m) => rows.get(m.id)));
  // A zone nobody has described yet does not stand in front of machines that can be used.
  const known = open.filter((z) => found.some((m) => m.in === z));
  const others = found.filter((m) => !m.in);
  $('list').replaceChildren(...known.map((z) => rows.get(z.id)), ...(known.length && others.length ? [el('li.rest-head', { text: `别处　${others.length} 台` })] : []), ...others.map((m) => rows.get(m.id)), ...open.filter((z) => !known.includes(z)).map((z) => rows.get(z.id)));
  $('tally').replaceChildren(...(found.length || open.length || !machines.length
    ? [machines.length || zones.length ? what ? `“${what}”有 ${found.length} 台` : `一共 ${found.length} 台，点一台看怎么用` : '还没有登记机器。知道哪里有，可以来登记第一台。']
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
if (document.prerendering) document.addEventListener('prerenderingchange', () => { const view = handedOver(); if (view) { ready = performance.now() + ARRIVAL; atlas.take(view); } heed(); }, { once: true });
