// Around a page some editor's agent made: whose it is and the way back. The page itself is shut in its frame (server/pages.js).
import { el } from './common.js';

const $ = (id) => document.getElementById(id);
const page = JSON.parse($('state').textContent);
if (page) {
  $('name').textContent = page.name;
  $('about').hidden = false;
  if (page.draft) {
    document.body.classList.add('draft');
    $('about').textContent = '预览，还没有发布';
  }
  $('main').append(el('iframe', { src: page.frame, title: page.name, sandbox: 'allow-scripts allow-popups allow-popups-to-escape-sandbox', referrerpolicy: 'no-referrer' }));
} else {
  $('name').textContent = '没有这个页面';
  $('main').append(el('p.empty', {}, '它可能已经下架，或者预览过期了。', el('a', { href: '/', text: '回到首页' })));
}
