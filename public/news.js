// 动态: the console's notices, what the members post in the official site's community, and its update log in one list.
import { el, face } from './common.js';
import { feed } from './feed.js';
import { EASE, reveal, still } from './motion.js';

const $ = (id) => document.getElementById(id);
const { notices, factions } = JSON.parse($('state').textContent);
const seats = new Map(factions.flatMap((faction) => faction.members.map((member) => [member.id, { faction, member }])));
const KINDS = { notice: '公告', community: '社区', update: '服务器' };
const ORDER = Object.keys(KINDS);
const FIRST = 7;
const STEP = 12;
const OFFICIAL = 'https://zenoxs.cn';

let items = [];
let kind = ''; // '' for everything
let limit = FIRST;
let loaded = false;

const out = (href) => ({ href, target: '_blank', rel: 'noopener' });
const [year, md] = [(day) => day.slice(0, 4), (day) => day.slice(5).replace('-', '.')];
const time = (day) => el('time', { datetime: day }, el('b', { text: md(day) }), el('small', { text: year(day) }));

/** A post has no title as a rule: its first line stands for one, and one without words is known by its pictures. */
function post(p) {
  const [first, ...rest] = p.title ? [p.title, p.text] : (p.text ?? '').split('\n');
  return { ...p, kind: 'community', title: first || (p.count ? `发了 ${p.count} 张照片` : '发了一条动态'), text: rest.filter(Boolean).join('\n'), ...seats.get(p.member) };
}
function collect({ updates, community } = {}) {
  items = [
    ...notices.map((n) => ({ kind: 'notice', day: n.day, title: n.title, text: n.body, link: n.link })),
    ...(updates ?? []).map((d) => ({ kind: 'update', day: d.day, title: d.items[0].text, entries: d.items, count: d.total, link: `${OFFICIAL}/updates` })),
    ...(community ?? []).map(post),
  ].sort((a, b) => (a.day === b.day ? ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) : a.day < b.day ? 1 : -1));
}

/* ---- Pieces ---- */
const entries = (item, max = Infinity) => el('ul.entries', {}, ...item.entries.slice(0, max).map((e) => el('li', {}, el('b', { text: e.kind }), el('p', { text: e.text }))));
const LINK = { notice: '打开链接', update: '看官网更新日志', community: '去社区看' };
const toSource = (item, spec = 'a.btn') => item.link && el(spec, { ...out(item.link), text: LINK[item.kind] });

/** A picture from the community, made small by the official site; the original if that fails, and nothing if that fails too. */
function picture({ src, width, height }, size, alt = '') {
  const full = OFFICIAL + src;
  return el('img', {
    src: `${OFFICIAL}/_next/image?url=${encodeURIComponent(src)}&w=${size}&q=75`, alt, width, height, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
    onerror: ({ currentTarget: img }) => { if (img.src === full) img.parentElement.remove(); else img.src = full; },
  });
}
const author = (item, size) => [item.member && face(item.member, size), el('span', { text: item.name })];

function row(item, i) {
  const shot = item.photos?.[0];
  const line = [
    el('span.kind', { text: KINDS[item.kind] }), time(item.day),
    el('span.headline', {}, el('span', { text: item.title }), item.kind === 'community' ? el('small.by', {}, ...author(item, 18), item.count > 1 && el('span', { text: `${item.count} 张` }))
      : item.count > 1 && el('small', { text: `共 ${item.count} 项` })),
    shot && el('span.thumb', {}, picture(shot, 256)),
    el('i.sign', { 'aria-hidden': 'true' }),
  ];
  const folded = (item.kind === 'update' && item.count > 1) || (item.kind === 'notice' && item.text);
  const body = !folded && item.link ? el(shot ? 'a.line.leaves.pictured' : 'a.line.leaves', out(item.link), ...line)
    : folded ? el('details', {}, el('summary.line', {}, ...line), el('div.more', {}, item.entries ? entries(item) : el('p.body', { text: item.text }), toSource(item)))
      : el('div.line', {}, ...line);
  return el('li', { vars: { i: Math.min(i, 4) } }, body);
}
const digits = (text) => el('span.digits', { 'aria-hidden': 'true' }, ...[...text].map((c, i) => el('span', { vars: { i } }, el('i', { text: c }))));
/** The first pictures of the newest post, the rest as a number. */
const gallery = ({ photos, count, link }) => photos.length > 0 && el('a.gallery', { ...out(link), 'data-n': Math.min(photos.length, 4), 'aria-label': `在社区看 ${count} 张照片` },
  ...photos.slice(0, 4).map((p, i) => el('span.shot', { vars: { i }, 'data-more': i === 3 && count > 4 ? `+${count - 4}` : null }, picture(p, i ? 384 : 828))));
const byline = (item) => el('p.byline', {},
  el('button.author', { type: 'button', title: '看席位', 'aria-label': `看 ${item.name} 的席位`, onclick: () => dispatchEvent(new CustomEvent('seat', { detail: item.member?.id })) }, ...author(item, 36)),
  item.faction && el('span.of', { vars: { tint: item.faction.color }, text: item.faction.name }),
  el('span.liked', { text: [item.likes && `${item.likes} 赞`, item.comments && `${item.comments} 评论`].filter(Boolean).join('　') }));
function lead(item) {
  const community = item.kind === 'community';
  $('lead').classList.toggle('pictured', Boolean(community && item.photos.length));
  return [
    el('p.stamp', {}, el('span.kind', { text: KINDS[item.kind] }), el('time', { datetime: item.day, 'aria-label': item.day }, digits(md(item.day)), el('small', { 'aria-hidden': 'true', text: year(item.day) }))),
    el('h3', {}, item.link && item.kind !== 'update' ? el('a', { ...out(item.link), text: item.title }) : item.entries ? `服务器更新 ${item.count} 项` : item.title),
    item.entries ? entries(item, 3) : item.text && el('p.body', { text: item.text }),
    community && gallery(item),
    community && byline(item),
    toSource(item, 'a.btn.primary'),
  ].filter(Boolean);
}

/* ---- The section ---- */
const tabs = new Map();
const mark = el('i.tab-mark', { 'aria-hidden': 'true' });
function drawTabs() {
  const kinds = ORDER.filter((k) => items.some((i) => i.kind === k));
  tabs.clear();
  for (const k of kinds.length > 1 ? ['', ...kinds] : []) {
    tabs.set(k, el('button', { type: 'button', 'aria-pressed': k === kind, text: KINDS[k] ?? '全部', onclick: () => choose(k) }));
  }
  $('tabs').replaceChildren(...tabs.values(), mark);
  moveMark();
}
function moveMark() {
  const tab = tabs.get(kind);
  mark.hidden = !tab;
  if (tab) mark.style.transform = `translateX(${tab.offsetLeft}px) scaleX(${tab.offsetWidth / 100})`;
}
new ResizeObserver(moveMark).observe($('tabs'));

function draw() {
  const shown = items.filter((i) => !kind || i.kind === kind);
  // What the town itself announced comes first, then what its people posted, then the server's own news.
  const first = (!kind && ['notice', 'community'].map((k) => shown.find((i) => i.kind === k)).find(Boolean)) || shown[0];
  const rest = shown.filter((i) => i !== first);
  $('lead').hidden = !first;
  $('lead').replaceChildren(...(first ? lead(first) : []));
  $('feed').replaceChildren(...rest.slice(0, limit).map(row));
  $('feed-more').hidden = rest.length <= limit;
  $('feed-more').textContent = `再看 ${Math.min(STEP, rest.length - limit)} 条`;
  $('feed-note').hidden = loaded && (shown.length > 0 || Boolean(kind));
  if (loaded) $('feed-note').textContent = '现在没有动态。';
}
async function choose(next) {
  if (next === kind) return;
  kind = next;
  limit = FIRST;
  for (const [k, tab] of tabs) tab.setAttribute('aria-pressed', k === kind);
  moveMark();
  const body = [$('lead'), $('feed')];
  if (!still.matches) await Promise.all(body.map((node) => node.animate({ opacity: 0, transform: 'translateX(-12px)' }, { duration: 110, easing: 'ease-in', fill: 'forwards' }).finished));
  draw();
  for (const node of body) { for (const a of node.getAnimations()) a.cancel(); node.classList.remove('swap'); }
  requestAnimationFrame(() => body.forEach((node) => node.classList.add('swap', 'seen')));
}
$('feed-more').addEventListener('click', () => {
  const from = limit;
  limit += STEP;
  draw();
  $('feed').children[from]?.querySelector('.line').focus({ preventScroll: true });
});

collect();
draw();
drawTabs();
feed.then((data) => {
  loaded = true;
  collect(data);
  draw();
  drawTabs();
  const missing = [!data.community && '镇民动态', !data.updates && '服务器更新'].filter(Boolean);
  if (missing.length && items.length) { $('feed-note').hidden = false; $('feed-note').textContent = `${missing.join('和')}暂时读不到，过几分钟再来看。`; }
  // The line at the foot of the chamber says what is newest.
  if (items[0]) {
    $('cue').querySelector('b').textContent = md(items[0].day);
    const text = $('cue-text');
    text.textContent = `${items[0].name ?? KINDS[items[0].kind]}　${items[0].title}`;
    if (!still.matches) text.animate([{ opacity: 0, transform: 'translateY(60%)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: EASE });
  }
});
reveal(document.querySelector('.news-head'), $('lead'), $('feed'));
