// 小镇: what the official site says about the town, told beside a cloud of dots that takes the shape of what is being
// said: the founders' emblems, the town's own mark, one square per place in the town, the places still free.
import { edgeOf, el, emblem, face, profileUrl, readable } from './common.js';
import { foundersIn } from './founders.js';
import { feed } from './feed.js';
import { countUp, drop, reveal, still } from './motion.js';
import { createParticles, dots } from './particles.js';

const $ = (id) => document.getElementById(id);
const { settings, factions } = JSON.parse($('state').textContent);
const section = $('town');
const story = $('story');
const OFFICIAL = 'https://zenoxs.cn/towns';
const DAY = 86_400_000;
const MOST = 320; // more places than this would be too small to tell apart

const dotted = (at) => new Date(at).toLocaleDateString('sv', { timeZone: 'Asia/Shanghai' }).replaceAll('-', '.');
// Each part of the story goes with a shape of the cloud, see particles.js.
const [EMBLEMS, MARK, PLACES, FREE] = [0, 1, 2, 3];
const beat = (shape, ...children) => ({ shape, node: el('section.beat', {}, el('div', {}, ...children)) });

function tell(town) {
  const founders = town?.intro ? foundersIn(town.intro, factions) : [];
  const united = founders.length > 1 && town.intro.includes('联合');
  const name = town?.name ?? settings.town;
  const letters = town?.letters.length ? town.letters : [...name].map((text) => ({ text, color: '#f4f6f6' }));
  const free = town?.limit > town?.members ? town.limit - town.members : 0;
  const recruiting = town?.status === '招新中';

  const places = town?.members != null && town.limit >= town.members && town.limit <= MOST ? town.limit : 0;

  const beats = [beat(town ? EMBLEMS : MARK,
    town?.status && el(recruiting ? 'p.status.open' : 'p.status', { text: town.status }),
    el('h2', { 'aria-label': name }, ...letters.map(({ text, color }, i) => el('span', { 'aria-hidden': 'true', vars: { i, tint: readable(color) } }, el('i', { text })))),
    united && el('p.origin', {}, '由', ...founders.flatMap((f, i) => [i > 0 && (i === founders.length - 1 ? '和' : '、'), el('b', { vars: { 'tint-text': readable(f.color) }, text: f.name })]), '联合成立'),
    !town && el('p.origin', { text: '暂时读不到官网上的小镇资料，过几分钟再来看。' }),
    !town && el('a.btn', { href: OFFICIAL, target: '_blank', rel: 'noopener', text: '去官网看小镇' }),
  )];
  if (town?.intro) beats.push(beat(MARK, el('h3', { text: '小镇介绍' }), el('p.intro', { text: town.intro })));

  const facts = [];
  if (town?.members != null) {
    const n = el('strong', { text: town.members });
    facts.push(el('div.members', {}, el('dt', { text: '成员' }), el('dd', {}, n, town.limit && el('span', { text: `/ ${town.limit}` })),
      town.limit && el('i.meter', { vars: { part: Math.min(1, town.members / town.limit).toFixed(3) }, 'aria-hidden': 'true' })));
    facts.at(-1).addEventListener('seen', () => countUp(n, town.members));
  }
  for (const [label, value, note] of [
    ['建镇', town?.founded && Math.floor((Date.now() - Date.parse(town.founded)) / DAY), town?.founded && `天，始于 ${dotted(town.founded)}`],
    ['本月繁荣度', town?.prosperity, ''],
  ]) {
    if (value == null) continue;
    const n = el('strong', { text: value });
    facts.push(el('div', {}, el('dt', { text: label }), el('dd', {}, n, note && el('span', { text: note }))));
    facts.at(-1).addEventListener('seen', () => countUp(n, value));
  }
  if (town?.leader) {
    facts.push(el('div', {}, el('dt', { text: '镇长' }), el('dd', {}, el('a.leader', { href: profileUrl(settings, town.leader.name), target: '_blank', rel: 'noopener' }, face(town.leader, 40), town.leader.name))));
  }
  if (facts.length) beats.push(beat(places ? PLACES : MARK, el('h3', { text: '小镇现况' }), el('dl', {}, ...facts)));
  if (town?.status) {
    beats.push(beat(places ? FREE : MARK,
      el('h3', { text: recruiting ? (free ? `还有 ${free} 个名额` : '正在招新') : town.status === '暂满' ? '名额已满' : '现在不招新' }),
      town.requirements && el('p.wanted', { text: town.requirements }),
      el('p.actions', {}, el(recruiting ? 'a.btn.primary' : 'a.btn', { href: OFFICIAL, target: '_blank', rel: 'noopener', text: recruiting ? '去官网申请入镇' : '去官网看小镇' })),
      town.updated && el('p.source', { text: `以上资料来自服务器官网，招新信息更新于 ${dotted(town.updated)}。` }),
    ));
  }
  story.replaceChildren(...beats.map((b) => b.node));
  reveal(...story.querySelectorAll('.beat > div > *:not(dl), dl > div'));
  return { beats, places, members: town?.members, founders: founders.length ? founders : factions.filter((f) => f.logo).slice(0, 3) };
}

/* ---- The dots ---- */
async function gather({ beats, places, members, founders }) {
  const portrait = matchMedia('(max-width: 1099px), (max-height: 639px)');
  const per = portrait.matches ? 9 : 16; // dots in one square of the grid
  const count = (places || 175) * per;
  const [mark, ...emblems] = await Promise.all([dots('/img/millennium-mark-outline.svg', count), ...founders.map((f) => dots(f.logo && `/logo/${f.logo}`, Math.floor(count / founders.length)))]);
  const cloud = createParticles($('particles'), { count, per, places, members, mark, groups: founders.length ? founders.map((f, i) => ({ dots: emblems[i], color: edgeOf(f.color) })) : [{ dots: mark, color: '#18d1ff' }] });
  $('founders').replaceChildren(...founders.map((f, i) => el('span', { text: f.name, vars: { ...cloud.spots[i], 'tint-text': readable(f.color) } })));

  let landing = 0;
  let middles = []; // measured from the top of the section, which moves when something above it opens
  /** The shape for where the page is scrolled to: it changes on the way from one part of the story to the next. */
  function follow() {
    const top = section.getBoundingClientRect().top;
    const y = innerHeight * (portrait.matches ? 0.72 : 0.5) - top;
    const i = middles.findLastIndex((m) => m <= y);
    const between = (a, b, t) => a + (b - a) * Math.min(1, Math.max(0, t));
    let shape;
    // Finish forming the emblems at the navigation anchor, even on short screens.
    if (i < 0) shape = between(beats[0].shape, -1, Math.min(top - landing, middles[0] - y) / (innerHeight * 0.55));
    else if (i === beats.length - 1) shape = beats[i].shape;
    else shape = between(beats[i].shape, beats[i + 1].shape, ((y - middles[i]) / (middles[i + 1] - middles[i]) - 0.22) / 0.56);
    cloud.to(shape);
    section.classList.toggle('named', beats[0].shape === EMBLEMS && Math.abs(shape) < 0.3);
  }
  new ResizeObserver(() => {
    const { top } = section.getBoundingClientRect();
    landing = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
    middles = beats.map(({ node }) => { const r = node.getBoundingClientRect(); return r.top - top + r.height / 2; });
    cloud.resize();
    follow();
  }).observe(section);
  addEventListener('scroll', follow, { passive: true });
  new IntersectionObserver(([{ isIntersecting }]) => cloud.show(isIntersecting)).observe($('orbit'));
  if (!still.matches && matchMedia('(hover: hover) and (pointer: fine)').matches) cloud.follow($('orbit'));
}

if (!settings.town) drop(section);
else feed.then(({ town }) => gather(tell(town ?? null))).catch((error) => { console.error(error); $('orbit').hidden = true; });
