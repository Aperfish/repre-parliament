import { drawChamber, initial, pixelsPerUnit } from './chamber.js';
import { edgeOf, el, emblem, face, profileUrl, readable, store } from './common.js';

const $ = (id) => document.getElementById(id);
const { settings, factions } = JSON.parse($('state').textContent);
const everyone = factions.flatMap((faction) => faction.members.map((member) => ({ faction, member })));
const total = everyone.length;
const svg = $('house');
const dossier = $('dossier');
const tip = $('tip');
const touch = matchMedia('(hover: none)');

let chamber = { seats: [] };
let namesOn = store.get('repre-names') !== '0';
let facesOn = store.get('repre-faces') === '1';
let zoom = 0;
let picked = null; // faction whose card is pressed
let hovered = null; // faction under the pointer
let query = '';
let current = null; // member in the dossier

/* ---- Fixed text ---- */
$('title').textContent = settings.title;
$('subtitle').textContent = settings.subtitle;
if (settings.homeUrl) { $('home').href = settings.homeUrl; $('leave').href = settings.homeUrl; } else $('leave').hidden = true;
$('empty').hidden = total > 0;

/* ---- Highlighting ---- */
const formerNames = (member) => member.formerNames ?? [];
const has = (name) => name.toLowerCase().includes(query);
const matches = (member) => has(member.name) || formerNames(member).some(has);
function highlight() {
  const focus = hovered ?? picked;
  for (const seat of chamber.seats) {
    seat.node.classList.toggle('dim', focus ? seat.faction !== focus : Boolean(query) && !matches(seat.member));
    seat.node.classList.toggle('on', seat.member === current);
  }
  for (const [id, nodes] of chamber.backs ?? []) for (const node of nodes) node.classList.toggle('lit', id === focus?.id);
  svg.classList.toggle('focused', Boolean(focus));
  for (const node of document.querySelectorAll('[data-faction]')) node.classList.toggle('dim', Boolean(focus) && node.dataset.faction !== focus.id);
  for (const row of document.querySelectorAll('.person')) row.classList.toggle('on', row.dataset.id === current?.id);
}
const hoverable = (faction) => ({
  onmouseenter: () => { hovered = faction; highlight(); },
  onmouseleave: () => { hovered = null; highlight(); },
});
const tint = (faction) => ({ tint: faction.color, edge: edgeOf(faction.color), 'tint-text': readable(faction.color) });
const crest = (faction) => (faction.logo ? emblem(faction) : el('span.roundel', { 'aria-hidden': 'true', text: initial(faction) }));

/* ---- Current seat ---- */
const heading = (...words) => el('h2', {}, ...words.map((text) => el('span', { text })));
function showDossier() {
  const seat = everyone.find((s) => s.member === current);
  if (!seat) {
    dossier.replaceChildren(heading('当前', '席位'), el('.slip', {},
      el('.portrait', {}, el('img.blank', { src: '/img/seal.svg', alt: '', width: 118, height: 116 })),
      el('p.band', { text: '未选席位' }),
      el('.details', {}, el('p.hint', { text: total ? (touch.matches ? '点一个席位看档案' : '指向一个席位看档案') : '议院里还没有成员' }))));
    return;
  }
  const { member, faction } = seat;
  const former = formerNames(member);
  const slip = el(member.bio ? '.slip.wordy' : '.slip', { vars: tint(faction) },
    el('.portrait', {},
      el('button.clear', { type: 'button', 'aria-label': '取消选择', title: '取消选择', onclick: () => select(null) }),
      face(member, 96)),
    el(member.name.length > 16 ? 'p.band.id.long' : 'p.band.id', { text: member.name }),
    el('.details.scroll', {},
      el('p.party', {}, crest(faction), el('span', { text: faction.name }), member.title && el('span.office', { text: member.title })),
      member.claimed === true && el('p.claimed', { text: '本人已认领' }),
      former.length > 0 && el('p.former', {}, '曾用名 ', el('span', { text: former.join('、') })),
      member.bio && el('p.bio', { text: member.bio })),
    el('.actions', {},
      el('button.btn', { type: 'button', 'aria-label': '上一席', title: '上一席', text: '‹', onclick: () => step(-1) }),
      el('a.btn.go', { href: profileUrl(settings, member.name), target: '_blank', rel: 'noopener', text: '查看官网档案' }),
      el('button.btn', { type: 'button', 'aria-label': '下一席', title: '下一席', text: '›', onclick: () => step(1) })));
  dossier.replaceChildren(heading('当前', '席位'), slip);
}
function select(member) {
  if (member === current) return;
  const held = dossier.contains(document.activeElement) && document.activeElement.getAttribute('aria-label');
  current = member;
  showDossier();
  if (held) (dossier.querySelector(`[aria-label="${held}"]`) ?? $('search')).focus({ preventScroll: true });
  highlight();
}
const neighbour = (member, by) => { const { seats } = chamber; return seats[(seats.findIndex((s) => s.member === member) + by + seats.length) % seats.length]; };
const step = (by) => select(neighbour(current, by).member);

/* ---- The house ---- */
const seatOf = (node) => { const a = node?.closest?.('.seat'); return a && chamber.seats.find((s) => s.node === a); };
function showTip({ node, member, faction }) {
  tip.style.setProperty('--tint-text', readable(faction.color));
  tip.replaceChildren(el('strong', { text: member.name }), el('span', { text: faction.name }));
  tip.hidden = false;
  const s = node.querySelector('.ring').getBoundingClientRect();
  const { width, height } = tip.getBoundingClientRect();
  tip.style.left = `${Math.min(Math.max(8, s.left + s.width / 2 - width / 2), innerWidth - width - 8)}px`;
  tip.style.top = `${s.top - height - 8 < 4 ? s.bottom + 8 : s.top - height - 8}px`;
}
// The dossier waits until the pointer rests, so it can be reached across other seats without changing on the way.
let resting;
svg.addEventListener('pointerover', (e) => {
  const seat = e.pointerType === 'mouse' && seatOf(e.target);
  if (!seat) return;
  clearTimeout(resting);
  showTip(seat);
  resting = setTimeout(select, 90, seat.member);
});
svg.addEventListener('pointerout', (e) => { if (!seatOf(e.relatedTarget)) { clearTimeout(resting); tip.hidden = true; } });
svg.addEventListener('focusin', (e) => { const seat = seatOf(e.target); if (seat?.node.matches(':focus-visible') && !touch.matches) select(seat.member); });
svg.addEventListener('keydown', (e) => {
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  const from = by && seatOf(e.target);
  if (!from) return;
  e.preventDefault();
  const to = neighbour(from.member, by);
  from.node.tabIndex = -1;
  to.node.tabIndex = 0;
  to.node.focus({ focusVisible: true });
});
// Seats are too small for a fingertip, so a tap picks the nearest one and fills the dossier instead of leaving.
svg.addEventListener('click', (e) => {
  if (!touch.matches && e.pointerType !== 'touch') return;
  e.preventDefault();
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  const distance = (s) => Math.hypot(s.cx - p.x, s.cy - p.y);
  const nearest = chamber.seats.reduce((a, b) => (!a || distance(b) < distance(a) ? b : a), null);
  if (!nearest || distance(nearest) > chamber.pitch) return select(null);
  select(nearest.member);
  dossier.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
});

function draw() {
  const focused = seatOf(document.activeElement)?.member;
  zoom = pixelsPerUnit(svg);
  chamber = drawChamber(svg, { settings, factions }, { names: namesOn, faces: facesOn, zoom });
  $('toggle-names').hidden = !chamber.namesFit;
  $('toggle-faces').hidden = !total;
  tip.hidden = true;
  if (focused) {
    chamber.seats[0].node.tabIndex = -1;
    const { node } = chamber.seats.find((s) => s.member === focused);
    node.tabIndex = 0;
    node.focus({ preventScroll: true });
  }
  highlight();
}
for (const [button, read, write, key] of [
  ['toggle-names', () => namesOn, (v) => { namesOn = v; }, 'repre-names'],
  ['toggle-faces', () => facesOn, (v) => { facesOn = v; }, 'repre-faces'],
]) {
  $(button).setAttribute('aria-pressed', read());
  $(button).addEventListener('click', () => {
    write(!read());
    store.set(key, read() ? '1' : '0');
    $(button).setAttribute('aria-pressed', read());
    draw();
  });
}

/* ---- Spread of seats ---- */
const majority = Math.floor(total / 2) + 1;
$('spread').hidden = total < 2;
$('total').textContent = total;
$('majority').textContent = majority;
{
  const largest = Math.max(0, ...factions.map((f) => f.members.length));
  const span = Math.max(majority, largest) * 1.1;
  const every = [1, 2, 5, 10, 20, 50, 100].find((n) => span / n <= 10) ?? 200;
  const chart = $('chart');
  const share = (n) => `${((n / span) * 100).toFixed(2)}%`;
  chart.setAttribute('aria-label', `过半需要 ${majority} 席。${factions.map((f) => `${f.name} ${f.members.length} 席`).join('，')}`);
  chart.style.setProperty('--every', share(every));
  chart.style.setProperty('--majority', share(majority));
  chart.append(...factions.map((f) => el('i', { 'data-faction': f.id, title: `${f.name} ${f.members.length} 席`, vars: { ...tint(f), size: share(f.members.length) }, ...hoverable(f) })));
}

/* ---- Factions ---- */
const cards = new Map(factions.map((f) => [f, el('button.card', {
  type: 'button', 'aria-pressed': 'false', 'data-faction': f.id, title: f.name, vars: tint(f), ...hoverable(f),
  onclick: () => show({ faction: picked === f ? null : f }),
}, el('span.name', { text: f.name }), crest(f), el('span.count', { text: `${f.members.length}个席位` }))]));
$('factions').append(...cards.values());
$('factions').hidden = !factions.length;
$('factions').style.setProperty('--n', factions.length);
$('factions').style.setProperty('--half', Math.ceil(factions.length / 2));
document.body.classList.toggle('many', factions.length > 7);
document.body.classList.toggle('crowded', factions.length > 14);

/** The roster lists one faction, or the matches of a search, or everyone: choosing one drops the other. */
function show({ faction = null, text = '' } = {}) {
  picked = faction;
  query = text.trim().toLowerCase();
  if (!text) $('search').value = '';
  for (const [f, card] of cards) card.setAttribute('aria-pressed', f === picked);
  renderList();
  highlight();
}

/* ---- Roster ---- */
function person({ member, faction }) {
  const old = query && !has(member.name) && formerNames(member).find(has);
  return el('li', {}, el('a.person', {
    href: profileUrl(settings, member.name), target: '_blank', rel: 'noopener', 'data-id': member.id, vars: tint(faction),
    onmouseenter: () => { if (!touch.matches) select(member); },
  },
  face(member, 22),
  el('span.id', {}, member.name, old && el('small', { text: `曾用名 ${old}` })),
  member.title && el('span.office', { text: member.title }),
  member.claimed === true && el('span.tick', { role: 'img', 'aria-label': '本人已认领', title: '本人已认领' })));
}
function renderList() {
  const found = query ? everyone.filter((s) => matches(s.member)) : everyone.filter((s) => !picked || s.faction === picked);
  $('tally').textContent = query ? `找到 ${found.length} 人` : `${picked ? picked.name : '全体成员'} ${found.length} 人`;
  $('tally').style.setProperty('--tint-text', picked ? readable(picked.color) : 'inherit');
  $('list').replaceChildren(...[
    picked?.description && el('p.about', { text: picked.description }),
    found.length > 0 && el('ul.people', {}, ...found.map(person)),
    query && !found.length && el('p.none', { text: '没有这个 ID，换个写法试试。' }),
  ].filter(Boolean));
  $('list').scrollTop = 0;
}
$('search').addEventListener('input', (e) => show({ text: e.target.value }));
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('guide').matches(':popover-open')) return;
  if (current && !query) select(null); else show();
});

/* ---- Start ---- */
showDossier();
renderList();
svg.classList.add('booting');
draw();
setTimeout(() => svg.classList.remove('booting'), 1300);
document.fonts.load('17px Oxanium').then(() => { if (namesOn) draw(); }); // labels are measured with the real font
new ResizeObserver(() => { if (Math.abs(pixelsPerUnit(svg) / zoom - 1) > 0.01) draw(); }).observe(svg);
addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
