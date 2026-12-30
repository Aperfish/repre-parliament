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
  return wide.matches ? [map.clientWidth * 0.2, cut + 110, 110, cut * 0.6 + 80] : [70, 90, 70, 60];
}
function prepare() {
  atlas = createAtlas(map, { places: [], all: [...zones, ...machines], picture, hrefOf: ({ id }) => `${PAGE}#${id}`, room });
  atlas.show([...zones, ...machines]);
  // The other page is fetched ahead, so that going there is one movement and no wait. Its files go into the cache by
  // plain requests, as Safari does not know the link that fetches the page itself.
  for (const name of ['machines.js', 'machine-form.js', 'machines.css', 'machine-form.css']) fetch(new URL(name, import.meta.url), { priority: 'low' }).then((res) => res.arrayBuffer()).catch(() => { /* then it is fetched over there */ });
  document.head.append(el('link', { rel: 'prefetch', href: PAGE }));
}
new IntersectionObserver(([{ isIntersecting }], observer) => { if (isIntersecting) { observer.disconnect(); prepare(); } }, { rootMargin: '100% 0px' }).observe(section);
// The map over there begins with what is to be seen here.
section.addEventListener('click', ({ target }) => {
  if (!atlas || !target.closest('a')) return;
  try { sessionStorage.setItem('repre-view', JSON.stringify({ ...atlas.view(), at: Date.now() })); } catch { /* it begins with its own */ }
});

/* ---- Coming in: the map is uncovered, then the pins land ---- */
map.addEventListener('seen', () => {
  map.classList.add('landing');
  setTimeout(() => map.classList.remove('landing'), 1700);
}, { once: true });
reveal(map, ...$('sites-in').children);
