// 动态: the console's notices, the official site's update log and the blog's posts in one list.
import { el } from './common.js';
import { feed } from './feed.js';
import { EASE, reveal, still } from './motion.js';

const $ = (id) => document.getElementById(id);
const { notices } = JSON.parse($('state').textContent);
const KINDS = { notice: '公告', update: '服务器', post: '博客' };
const ORDER = Object.keys(KINDS);
const FIRST = 7;
const UPDATES = 'https://zenoxs.cn/updates';

let items = [];
let kind = ''; // '' for everything
let open = false; // the whole list, not just its first rows
let loaded = false;

const out = (href) => ({ href, target: '_blank', rel: 'noopener' });
const [year, md] = [(day) => day.slice(0, 4), (day) => day.slice(5).replace('-', '.')];
const time = (day) => el('time', { datetime: day }, el('b', { text: md(day) }), el('small', { text: year(day) }));

function collect({ updates, posts } = {}) {
  items = [
    ...notices.map((n) => ({ kind: 'notice', day: n.day, title: n.title, text: n.body, link: n.link })),
    ...(updates ?? []).map((d) => ({ kind: 'update', day: d.day, title: d.items[0].text, entries: d.items, count: d.total, link: UPDATES })),
    ...(posts ?? []).map((p) => ({ kind: 'post', ...p })),
  ].sort((a, b) => (a.day === b.day ? ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) : a.day < b.day ? 1 : -1));
}

/* ---- Pieces ---- */
const entries = (item, max = Infinity) => el('ul.entries', {}, ...item.entries.slice(0, max).map((e) => el('li', {}, el('b', { text: e.kind }), el('p', { text: e.text }))));
const LINK = { notice: '打开链接', update: '看官网更新日志', post: '读全文' };
const toSource = (item, spec = 'a.btn') => item.link && el(spec, { ...out(item.link), text: LINK[item.kind] });

function row(item, i) {
  const line = [
    el('span.kind', { text: KINDS[item.kind] }), time(item.day),
    el('span.headline', {}, el('span', { text: item.title }), item.count > 1 && el('small', { text: `共 ${item.count} 项` })),
    el('i.sign', { 'aria-hidden': 'true' }),
  ];
  const folded = item.count > 1 || (item.kind === 'notice' && item.text);
  const body = !folded && item.link ? el('a.line.leaves', out(item.link), ...line)
    : folded ? el('details', {}, el('summary.line', {}, ...line), el('div.more', {}, item.entries ? entries(item) : el('p.body', { text: item.text }), toSource(item)))
      : el('div.line', {}, ...line);
  return el('li', { vars: { i: Math.min(i, 4) } }, body);
}
const digits = (text) => el('span.digits', { 'aria-hidden': 'true' }, ...[...text].map((c, i) => el('span', { vars: { i } }, el('i', { text: c }))));
function lead(item) {
  return [
    el('p.stamp', {}, el('span.kind', { text: KINDS[item.kind] }), el('time', { datetime: item.day, 'aria-label': item.day }, digits(md(item.day)), el('small', { 'aria-hidden': 'true', text: year(item.day) }))),
    el('h3', {}, item.link && item.kind !== 'update' ? el('a', { ...out(item.link), text: item.title }) : item.entries ? `服务器更新 ${item.count} 项` : item.title),
    item.entries ? entries(item, 3) : item.text && el('p.body', { text: item.text }),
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
  // What the town itself announced comes first, then what its blog wrote, then the server's own news.
  const first = (!kind && ['notice', 'post'].map((k) => shown.find((i) => i.kind === k)).find(Boolean)) || shown[0];
  const rest = shown.filter((i) => i !== first);
  $('lead').hidden = !first;
  $('lead').replaceChildren(...(first ? lead(first) : []));
  $('feed').replaceChildren(...(open ? rest : rest.slice(0, FIRST)).map(row));
  $('feed-more').hidden = open || rest.length <= FIRST;
  $('feed-more').textContent = `再看 ${rest.length - FIRST} 条`;
  $('feed-note').hidden = loaded && (shown.length > 0 || Boolean(kind));
  if (loaded) $('feed-note').textContent = '现在没有动态。';
}
async function choose(next) {
  if (next === kind) return;
  kind = next;
  open = false;
  for (const [k, tab] of tabs) tab.setAttribute('aria-pressed', k === kind);
  moveMark();
  const body = [$('lead'), $('feed')];
  if (!still.matches) await Promise.all(body.map((node) => node.animate({ opacity: 0, transform: 'translateX(-12px)' }, { duration: 110, easing: 'ease-in', fill: 'forwards' }).finished));
  draw();
  for (const node of body) { for (const a of node.getAnimations()) a.cancel(); node.classList.remove('swap'); }
  requestAnimationFrame(() => body.forEach((node) => node.classList.add('swap', 'seen')));
}
$('feed-more').addEventListener('click', () => {
  open = true;
  draw();
  $('feed').children[FIRST]?.querySelector('.line').focus({ preventScroll: true });
});

collect();
draw();
drawTabs();
feed.then((data) => {
  loaded = true;
  collect(data);
  draw();
  drawTabs();
  const missing = [!data.updates && '服务器更新', !data.posts && '博客文章'].filter(Boolean);
  if (missing.length && items.length) { $('feed-note').hidden = false; $('feed-note').textContent = `${missing.join('和')}暂时读不到，过几分钟再来看。`; }
  // The line at the foot of the chamber says what is newest.
  if (items[0]) {
    $('cue').querySelector('b').textContent = md(items[0].day);
    const text = $('cue-text');
    text.textContent = `${KINDS[items[0].kind]}　${items[0].title}`;
    if (!still.matches) text.animate([{ opacity: 0, transform: 'translateY(60%)' }, { opacity: 1, transform: 'none' }], { duration: 420, easing: EASE });
  }
});
reveal(document.querySelector('.news-head'), $('lead'), $('feed'));
