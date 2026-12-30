// 机器 on the home page: the map of the machines in small, and the ways into the page of their own.
import { createAtlas } from './atlas.js';
import { el } from './common.js';
import { icon } from './items.js';
import { reveal } from './motion.js';
import { goodsOf, picture, register } from './register.js';

const $ = (id) => document.getElementById(id);
const state = JSON.parse($('state').textContent);
const { machines, zones } = register({ ...state.works, factions: state.factions });
const section = $('machines');
const map = $('sites-map');
const PAGE = '/machines';
const MOST = 12; // things to choose from here

$('sites-sum').textContent = machines.length || zones.length
  ? `已登记 ${[machines.length && `${machines.length} 台机器`, zones.length && `${zones.length} 个区域`].filter(Boolean).join('、')}。点地图上的图标，看它怎么用、怎么传送过去。`
  : '还没有登记机器。知道哪里有，可以去登记第一台。';

/* ---- What they make ---- */
let atlas = null;
let before; // the world that was shown before something was pointed at
let resting;
/** Pointing at a thing leaves pins only on the machines that make it, in the world where most of them are. */
function light(name) {
  clearTimeout(resting);
  resting = setTimeout(() => {
    if (!atlas) return;
    before ??= atlas.view()?.world;
    atlas.show(machines.filter((m) => m.items.includes(name)));
  }, 90);
}
function unlight() {
  clearTimeout(resting);
  resting = setTimeout(() => {
    if (before) atlas.show([...zones, ...machines], before);
    before = undefined;
  }, 160);
}
const goods = goodsOf(machines);
$('wants-list').append(...goods.slice(0, MOST).map((name) => el('li', {}, el('a', {
  href: `${PAGE}#item=${encodeURIComponent(name)}`,
  onpointerenter: ({ pointerType }) => { if (pointerType === 'mouse') light(name); }, onpointerleave: unlight, onfocus: ({ target }) => { if (target.matches(':focus-visible')) light(name); }, onblur: unlight,
}, icon(name, 24), name))),
...(goods.length > MOST ? [el('li', {}, el('a', { href: PAGE, text: `全部 ${goods.length} 种` }))] : []));
$('wants').hidden = !goods.length;

/* ---- The map ---- */
const wide = matchMedia('(min-width: 1100px) and (min-height: 640px)');
/** What of the map lies under the slanted edges and the switch between the worlds. */
function room() {
  const cut = parseFloat(getComputedStyle(section).paddingTop);
  return wide.matches ? [map.clientWidth * 0.18, cut + 128, 150, cut * 0.6 + 60] : [64, 128, 84, 40];
}
function prepare() {
  atlas = createAtlas(map, { places: state.works.places, all: [...zones, ...machines], picture, hrefOf: ({ id }) => `${PAGE}#${id}`, room });
  atlas.show([...zones, ...machines]);
  // The other page is fetched ahead, so that going there is one movement and no wait. Its files go into the cache by
  // plain requests, as Safari does not know the link that fetches the page itself.
  for (const name of ['machines.js', 'machine-form.js', 'machines.css', 'machine-form.css']) fetch(new URL(name, import.meta.url), { priority: 'low' }).then((res) => res.arrayBuffer()).catch(() => { /* then it is fetched over there */ });
  setTimeout(foresee, document.documentElement.classList.contains('arriving') ? 1600 : 200);
}
/** What is to be seen here, and where on the screen its middle is. */
function note(more) { const box = map.getBoundingClientRect(); return JSON.stringify({ ...atlas.view(), middle: [box.left + box.width / 2, box.top + box.height / 2], at: Date.now(), ...more }); }
/** Has the other page made ready out of sight, where the browser can: but never while one page turns into the other. */
let rules = null;
function foresee() {
  rules?.remove();
  try { sessionStorage.setItem('repre-ahead', note()); } catch { /* it draws another part of the map ahead */ }
  rules = HTMLScriptElement.supports?.('speculationrules')
    ? el('script', { type: 'speculationrules', text: JSON.stringify({ prerender: [{ urls: [PAGE], eagerness: 'immediate' }] }) })
    : el('link', { rel: 'prefetch', href: PAGE });
  document.head.append(rules);
}
addEventListener('pagehide', () => {
  rules?.remove();
  clearTimeout(resting);
  if (before) atlas.show([...zones, ...machines], before); // for when one comes back
  before = undefined;
});
addEventListener('pageshow', ({ persisted }) => { if (persisted && rules) setTimeout(foresee, 1600); });
new IntersectionObserver(([{ isIntersecting, boundingClientRect: { top } }], observer) => {
  if (!isIntersecting) return;
  observer.disconnect();
  // Further down than one can see, it has time until the one page has turned into the other.
  setTimeout(prepare, top > innerHeight && document.documentElement.classList.contains('arriving') ? 900 : 0);
}, { rootMargin: '100% 0px' }).observe(section);
// The map over there begins with what is to be seen here. The page made ready is the one without anything chosen on it,
// so what the link names goes along on the same note.
section.addEventListener('click', (e) => {
  const link = e.target.closest('a');
  if (!atlas || !link) return;
  const ready = rules?.type === 'speculationrules' && link.hash && !(e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey);
  try { sessionStorage.setItem('repre-view', note({ group: link.dataset.group, ...(ready && { goal: link.hash }) })); } catch { return; /* it begins with its own */ }
  if (!ready) return;
  e.preventDefault();
  document.documentElement.classList.add('going'); // as passage.js does for links
  location.href = PAGE;
});

/* ---- Coming in: the map is uncovered, then the pins land ---- */
map.addEventListener('seen', () => {
  map.classList.add('landing');
  setTimeout(() => map.classList.remove('landing'), 1700);
}, { once: true });
reveal(map, ...$('sites-in').children);
