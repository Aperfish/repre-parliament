// The foot of the page: the year, and the blog's privacy policy and terms, which open here as they do there.
import { el } from './common.js';
import { feed } from './feed.js';

const $ = (id) => document.getElementById(id);
const { settings, pages = [] } = JSON.parse($('state').textContent);
const NAMES = { privacy: '隐私协议', terms: '服务条款' };
$('year').textContent = new Date().getFullYear();
$('foot-pages').hidden = !pages.length;
$('foot-pages').append(...pages.map((p) => el('a', { href: `/p/${p.id}`, text: p.name })));

/** Cloudflare's scrambling of addresses, as its own script undoes it: the first byte is the key to the others. */
function unscramble(hex) {
  const [key, ...rest] = hex.match(/../g).map((byte) => parseInt(byte, 16));
  return String.fromCharCode(...rest.map((byte) => byte ^ key));
}
const words = (line) => line.split(/\{mail:([\da-f]+)\}/).map((part, i) => {
  if (i % 2 === 0) return part;
  const address = unscramble(part);
  return el('a', { href: `mailto:${address}`, text: address });
});
let wanted = '';
async function show(kind) {
  wanted = kind;
  const title = (text) => el('h2', { id: 'policy-title', text });
  $('policy-text').replaceChildren(title(NAMES[kind]), el('p', { text: '正在读取。' }));
  const [first, ...lines] = (await feed).policies?.[kind] ?? [];
  if (wanted !== kind) return;
  $('policy-text').replaceChildren(...(first
    ? [title(first), ...lines.map((line) => el(/^\d+[.、]/.test(line) ? 'h3' : 'p', {}, ...words(line)))]
    : [title(NAMES[kind]), el('p', {}, '暂时读不到，可以去', settings.homeUrl ? el('a', { href: settings.homeUrl, target: '_blank', rel: 'noopener', text: '博客' }) : '博客', '的页脚看。')]));
  $('policy-text').scrollTop = 0;
}
for (const button of document.querySelectorAll('[data-policy]')) button.addEventListener('click', () => show(button.dataset.policy));
