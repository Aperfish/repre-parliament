import { drawChamber, initial, pixelsPerUnit } from './chamber.js';
import { edgeOf, el, emblem, face, profileUrl, readable, store } from './common.js';
import { createField } from './field.js';
import { drawGauge } from './gauge.js';
import { countUp, still, untilOpen } from './motion.js';

const $ = (id) => document.getElementById(id);
const { settings, factions } = JSON.parse($('state').textContent);
const everyone = factions.flatMap((faction) => faction.members.map((member) => ({ faction, member })));
const total = everyone.length;
const svg = $('house');
const dossier = $('dossier');
const tip = $('tip');
const touch = matchMedia('(hover: none)');

let chamber = { seats: [] };
let gauge = null;
const field = createField($('field'), $('gauge'), [$('title').parentElement, $('spread')]);
let namesOn = store.get('repre-names') !== '0';
let facesOn = store.get('repre-faces') === '1';
let zoom = 0;
let picked = null; // faction whose card is pressed
let hovered = null; // faction under the pointer
let query = '';
let current = null; // member in the dossier
const majority = Math.floor(total / 2) + 1;

/* ---- Fixed text ---- */
const late = untilOpen();
document.documentElement.style.setProperty('--late', `${late}ms`);
$('title').setAttribute('aria-label', settings.title);
$('title').append(...[...settings.title].map((char, i) => el('span', { 'aria-hidden': 'true', vars: { i } }, el('i', { text: char }))));
$('subtitle').textContent = settings.subtitle;
if (settings.homeUrl) { for (const id of ['home', 'foot-home', 'foot-owner']) $(id).href = settings.homeUrl; $('foot-home').hidden = false; }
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
  const seat = chamber.seats.find((s) => s.member === current);
  gauge?.point(seat);
  const angles = (focus ? chamber.seats.filter((s) => s.faction === focus) : [seat].filter(Boolean)).map((s) => s.angle);
  field.light(angles.length ? { from: Math.min(...angles), to: Math.max(...angles), colour: edgeOf((focus ?? seat.faction).color) } : {});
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
const heading = () => el('h2', { text: '当前席位' });
function showDossier() {
  const seat = everyone.find((s) => s.member === current);
  if (!seat) {
    dossier.replaceChildren(heading(), el('.slip.none', {},
      el('img.blank', { src: '/img/seal.svg', alt: '', width: 118, height: 116 }),
      el('p.hint', { text: total ? (touch.matches ? '点一个席位看档案' : '指向一个席位看档案') : '议院里还没有成员' })));
    return;
  }
  const { member, faction } = seat;
  const former = formerNames(member);
  const number = chamber.seats.findIndex((s) => s.member === member) + 1;
  dossier.replaceChildren(heading(), el(member.bio ? '.slip.wordy' : '.slip', { vars: tint(faction) },
    el('button.clear', { type: 'button', 'aria-label': '取消选择', title: '取消选择', onclick: () => select(null) }),
    el('.portrait', {}, face(member, 96), number > 0 && el('p.number', {}, el('strong', { text: number }), el('span', { text: `第 ${number} 席，共 ${total} 席` }))),
    el(member.name.length > 14 ? 'p.id.long' : 'p.id', {}, el('span', { text: member.name })),
    el('p.party', {}, crest(faction), el('span', { text: faction.name }), member.title && el('span.office', { text: member.title })),
    el('.details.scroll', {},
      member.claimed === true && el('p.claimed', { text: '本人已认领' }),
      former.length > 0 && el('p.former', {}, '曾用名 ', el('span', { text: former.join('、') })),
      member.bio && el('p.bio', { text: member.bio })),
    el('.actions', {},
      el('button.btn.prev', { type: 'button', 'aria-label': '上一席', title: '上一席', onclick: () => step(-1) }),
      el('a.btn.primary', { href: profileUrl(settings, member.name), target: '_blank', rel: 'noopener', text: '查看官网档案' }),
      el('button.btn.next', { type: 'button', 'aria-label': '下一席', title: '下一席', onclick: () => step(1) }))));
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
  tip.style.setProperty('--tint', faction.color);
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
  gauge = drawGauge($('gauge'), svg, chamber, factions, majority);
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
$('spread').hidden = total < 2;
countUp($('total'), total, { delay: late && late + 200 });
countUp($('majority'), majority, { delay: late && late + 200 });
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
const cards = new Map(factions.map((f, i) => [f, el('button.cell', {
  type: 'button', 'aria-pressed': 'false', 'data-faction': f.id, title: f.name, vars: { ...tint(f), i: Math.min(i, 5) }, ...hoverable(f),
  onclick: () => show({ faction: picked === f ? null : f }),
}, crest(f), el('span.name', { text: f.name }), el('span.count', {}, el('strong', { text: f.members.length }), '席'))]));
$('factions').append(...cards.values());
$('factions').hidden = !factions.length;
$('factions').style.setProperty('--n', factions.length);
document.body.classList.toggle('many', factions.length > 7);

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
const FOLD = 8;
function person({ member, faction }, i) {
  const old = query && !has(member.name) && formerNames(member).find(has);
  return el('li', { vars: { i: Math.min(i, 5) } }, el('a.person', {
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
  // On phones the page itself scrolls, so a long list starts folded.
  $('roster').classList.toggle('folded', found.length > FOLD);
  $('roster-more').hidden = found.length <= FOLD;
  $('roster-more').textContent = `展开全部 ${found.length} 人`;
}
$('roster-more').addEventListener('click', () => {
  $('roster').classList.remove('folded');
  $('roster-more').hidden = true;
  $('list').querySelectorAll('.person')[FOLD].focus({ preventScroll: true });
});
$('search').addEventListener('input', (e) => show({ text: e.target.value }));
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || $('guide').matches(':popover-open')) return;
  if (current && !query) select(null); else show();
});

/* ---- Start ---- */
showDossier();
renderList();
// Labels are measured with the real font, so the house waits for it, but not for long.
const font = document.fonts.load('17px Oxanium');
await Promise.race([font, new Promise((resolve) => { setTimeout(resolve, 700); })]);
const stage = svg.parentElement;
stage.style.setProperty('--late', `${untilOpen()}ms`); // time has passed since the title was set
stage.classList.add('booting');
draw();
setTimeout(() => stage.classList.remove('booting'), 1500 + untilOpen());
font.then(() => { if (namesOn) draw(); }, () => {});
new ResizeObserver(() => { if (Math.abs(pixelsPerUnit(svg) / zoom - 1) > 0.01) draw(); }).observe(svg);
addEventListener('scroll', () => { tip.hidden = true; }, { passive: true });
// The author of a post further down leads to their seat.
addEventListener('seat', ({ detail }) => {
  const seat = everyone.find((s) => s.member.id === detail);
  if (!seat) return;
  show();
  select(seat.member);
  scrollTo({ top: 0, behavior: still.matches ? 'instant' : 'smooth' });
  dossier.querySelector('.btn.primary').focus({ preventScroll: true });
});
