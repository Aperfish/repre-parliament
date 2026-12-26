import { drawChamber } from './chamber.js';
import { el, emblem, face, inkOn, profileUrl, readable, store } from './common.js';

const $ = (id) => document.getElementById(id);
const state = JSON.parse($('state').textContent);
const { settings, factions } = state;
const svg = $('house');
const dossier = $('dossier');
const total = factions.reduce((n, f) => n + f.members.length, 0);
const touch = matchMedia('(hover: none)');

let chamber = { seats: [] };
let namesOn = store.get('repre-names') !== '0';
let facesOn = store.get('repre-faces') === '1';
let namesFit = true;
let openFaction = null; // pinned by opening it in the roster
let hoverFaction = null;
let query = '';
let current = null; // seat shown in the dossier

/* ---- Fixed text ---- */
$('title').textContent = settings.title;
$('subtitle').textContent = settings.subtitle;
if (settings.homeUrl) $('home').href = settings.homeUrl;
$('total').textContent = total;
$('empty').hidden = total > 0;

/* ---- Highlighting ---- */
const matches = (member) => member.name.toLowerCase().includes(query);
function highlight() {
  const factionId = hoverFaction ?? (query ? null : openFaction);
  for (const seat of chamber.seats) {
    const lit = factionId ? seat.faction.id === factionId : !query || matches(seat.member);
    seat.node.classList.toggle('dim', !lit);
    seat.node.classList.toggle('on', seat.member === current?.member);
  }
  chamber.backs?.forEach((node, id) => node.classList.toggle('lit', id === factionId));
  svg.classList.toggle('focused', Boolean(factionId));
  for (const b of $('bar').children) b.classList.toggle('dim', Boolean(factionId) && b.dataset.id !== factionId);
  for (const a of document.querySelectorAll('.person')) a.classList.toggle('on', a.dataset.id === current?.member.id);
}

/* ---- Dossier ---- */
function showDossier(seat, { docked = false } = {}) {
  current = seat;
  const { member, faction } = seat;
  dossier.classList.toggle('docked', docked);
  dossier.style.cssText = '';
  dossier.style.setProperty('--tint-text', readable(faction.color));
  dossier.replaceChildren(
    el('.who', {}, face(member, 56), el('p.id', { text: member.name }), el('p.side', { text: faction.name }), member.title && el('p.office', { text: member.title })),
    member.bio && el('p.bio', { text: member.bio }),
    docked
      ? el('.actions', {},
        el('button.btn', { type: 'button', 'aria-label': '上一席', text: '‹', onclick: () => step(-1) }),
        el('a.btn.go', { href: profileUrl(settings, member.name), target: '_blank', rel: 'noopener', text: '查看官网档案' }),
        el('button.btn', { type: 'button', 'aria-label': '下一席', text: '›', onclick: () => step(1) }),
        el('button.btn', { type: 'button', 'aria-label': '关闭', text: '×', onclick: hideDossier }))
      : el('p.hint', { text: '点击查看官网档案' }),
  );
  dossier.hidden = false;
  document.body.classList.toggle('sheet-open', docked);
  if (!docked) {
    const s = seat.node.querySelector('.disc').getBoundingClientRect();
    const d = dossier.getBoundingClientRect();
    const gap = 14;
    const right = s.right + gap + d.width < innerWidth - 8;
    dossier.style.left = `${Math.max(8, right ? s.right + gap : s.left - gap - d.width)}px`;
    dossier.style.top = `${Math.min(Math.max(8, s.top + s.height / 2 - d.height / 2), innerHeight - d.height - 8)}px`;
  }
  highlight();
}
function hideDossier() {
  current = null;
  dossier.hidden = true;
  document.body.classList.remove('sheet-open');
  highlight();
}
function step(by) {
  const { seats } = chamber;
  const next = seats[(seats.indexOf(current) + by + seats.length) % seats.length];
  showDossier(next, { docked: true });
}

/* ---- The house ---- */
const seatOf = (node) => { const a = node?.closest?.('.seat'); return a && chamber.seats.find((s) => s.node === a); };
svg.addEventListener('pointerover', (e) => { if (e.pointerType === 'mouse') { const s = seatOf(e.target); if (s && s !== current) showDossier(s); } });
svg.addEventListener('pointerout', (e) => { if (e.pointerType === 'mouse' && current && !seatOf(e.relatedTarget)) hideDossier(); });
svg.addEventListener('focusin', (e) => { const s = seatOf(e.target); if (s && s.node.matches(':focus-visible') && !touch.matches) showDossier(s); });
svg.addEventListener('focusout', () => { if (!dossier.classList.contains('docked')) hideDossier(); });
svg.addEventListener('keydown', (e) => {
  const by = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
  const from = by && seatOf(e.target);
  if (!from) return;
  e.preventDefault();
  const { seats } = chamber;
  const to = seats[(seats.indexOf(from) + by + seats.length) % seats.length];
  from.node.tabIndex = -1;
  to.node.tabIndex = 0;
  to.node.focus({ focusVisible: true });
});
// Seats are too small for a fingertip, so a tap picks the nearest one and opens the sheet instead of leaving.
svg.addEventListener('click', (e) => {
  if (!touch.matches && e.pointerType !== 'touch') return;
  e.preventDefault();
  const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(svg.getScreenCTM().inverse());
  const distance = (s) => Math.hypot(s.cx - p.x, s.cy - p.y);
  const nearest = chamber.seats.reduce((a, b) => (!a || distance(b) < distance(a) ? b : a), null);
  if (nearest && distance(nearest) < chamber.pitch) showDossier(nearest, { docked: true });
  else hideDossier();
});

function draw() {
  chamber = drawChamber(svg, state, { names: namesOn && namesFit, faces: facesOn });
  if (current) current = chamber.seats.find((s) => s.member === current.member);
  highlight();
}
/** Names are only drawn while they would still be legible at this size. */
function fitNames() {
  const width = Math.min(svg.clientWidth, svg.clientHeight * (2080 / 1072));
  const fits = (17 * width) / 2080 >= 8.4;
  const changed = fits !== namesFit;
  namesFit = fits;
  $('toggle-names').hidden = !fits;
  return changed;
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

/* ---- Roster ---- */
const people = (list) => el('ul.people', {}, ...list.map(({ member }) => el('li', {}, el('a.person', {
  href: profileUrl(settings, member.name), target: '_blank', rel: 'noopener', 'data-id': member.id,
  onmouseenter: () => { current = chamber.seats.find((s) => s.member === member); highlight(); },
  onmouseleave: () => { if (dossier.hidden) current = null; highlight(); },
}, face(member, 24), el('span.id', { text: member.name }), member.title && el('small', { text: member.title })))));

function toggleFaction(id) {
  openFaction = openFaction === id ? null : id;
  hoverFaction = null;
  renderFactions();
  highlight();
}
const hoverable = (id) => ({
  onmouseenter: () => { hoverFaction = id; highlight(); },
  onmouseleave: () => { hoverFaction = null; highlight(); },
});
function renderFactions() {
  $('factions').replaceChildren(...factions.map((f) => {
    const open = f.id === openFaction;
    return el(open ? 'section.faction.open' : 'section.faction', { vars: { tint: f.color, 'tint-text': readable(f.color) } },
      el('button.faction-row', { type: 'button', 'aria-expanded': String(open), onclick: () => toggleFaction(f.id), ...hoverable(f.id) },
        emblem(f), el('span.name', { text: f.name }), el('span.count', { text: f.members.length })),
      open && f.description && el('p.about', { text: f.description }),
      open && people(f.members.map((member) => ({ member }))));
  }));
}
$('search').addEventListener('input', (e) => {
  query = e.target.value.trim().toLowerCase();
  const found = query ? factions.flatMap((faction) => faction.members.filter(matches).map((member) => ({ faction, member }))) : [];
  $('factions').hidden = Boolean(query);
  $('results').hidden = !query;
  $('results').replaceChildren(found.length ? people(found) : el('p.none', { text: '没有这个 ID，换个写法试试。' }));
  highlight();
});

/* ---- Balance ---- */
$('bar').replaceChildren(...factions.filter((f) => f.members.length).map((f) => {
  const b = el('button', { type: 'button', 'data-id': f.id, vars: { tint: f.color, ink: inkOn(f.color) }, text: f.members.length, title: f.name, 'aria-label': `${f.name} ${f.members.length} 席`, onclick: () => toggleFaction(f.id), ...hoverable(f.id) });
  b.style.flex = `${f.members.length} 1 0`;
  return b;
}));
const majority = Math.floor(total / 2) + 1;
$('majority').hidden = total < 2;
$('majority').textContent = `过半 ${majority} 席`;
$('majority').style.setProperty('--at', `${(majority / total) * 100}%`);

/* ---- Start ---- */
renderFactions();
fitNames();
svg.classList.add('booting');
draw();
setTimeout(() => svg.classList.remove('booting'), 1300);
document.fonts.load('17px Oxanium').then(() => { if (namesOn) draw(); }); // labels are measured with the real font
new ResizeObserver(() => { if (fitNames()) draw(); }).observe(svg);
addEventListener('scroll', () => { if (!dossier.hidden && !dossier.classList.contains('docked')) hideDossier(); }, { passive: true });
