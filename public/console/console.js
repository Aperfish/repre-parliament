// The console: signing in, the sections and the way between them. Each section draws itself from desk.js.
import { desk, connect, request } from './desk.js';
import { setupChanges } from './changes.js';
import { setupFinder } from './finder.js';
import { setupHome } from './home.js';
import { setupMachines } from './machines.js';
import { setupMembers } from './members.js';
import { setupNames } from './names.js';
import { setupNotices } from './notices.js';
import { setupReview } from './review.js';
import { setupSettings } from './settings.js';
import { attempt, closeDialog, focusKey, refocus, toast } from './ui.js';

const $ = (id) => document.getElementById(id);
const TITLES = { home: '总览', review: '审核', members: '成员', machines: '机器', notices: '公告', names: '改名', changes: '操作记录', settings: '设置' };
const section = (name) => document.querySelector(`[data-view="${name}"]`);
const readRoute = () => { const [name, ...rest] = decodeURIComponent(location.hash.slice(1)).split('/'); return name in TITLES ? { name, arg: rest.join('/') } : { name: 'home', arg: '' }; };
let route = readRoute();

/** A filter within a section takes the place of the last one; another section is a step to come back from. */
function go(path, { replace = false } = {}) {
  if (!replace) { location.hash = path; return; }
  history.replaceState(null, '', `#${path}`);
  route = readRoute();
  render();
}

const members = setupMembers({ box: section('members'), go });
const machines = setupMachines({ box: section('machines'), go });
const notices = setupNotices({ box: section('notices') });
const names = setupNames({ box: section('names'), editMember: members.editMember, onchange: () => { badges(); home.renewNames(); } });
const review = setupReview({ box: section('review'), machines, members });
const changes = setupChanges({ box: section('changes') });
const settings = setupSettings({ box: section('settings') });
const home = setupHome({ box: section('home'), members, machines, notices, names, review, settings, go });
const views = { home, review, members, machines, notices, names, changes, settings };
const finder = setupFinder({ members, machines, notices, names, settings, go });

/* ---- Drawing ---- */
function badges() {
  const mark = (name, count, what) => {
    const badge = document.querySelector(`#tabs [href="#${name}"] b`);
    badge.hidden = !count;
    badge.textContent = count;
    badge.setAttribute('aria-label', `${count} ${what}`);
  };
  mark('review', review.count(), '条待审核');
  mark('names', names.overview().urgent, '条需要处理');
}
function render() {
  const key = focusKey();
  $('me').hidden = desk.me.owner;
  $('me').textContent = `协管：${desk.me.name}`;
  badges();
  section(route.name).classList.remove('enter'); // what is drawn anew does not come in again
  views[route.name].render(route.arg);
  refocus(key);
}
function show({ moved = true } = {}) {
  for (const name of Object.keys(TITLES)) section(name).hidden = name !== route.name;
  for (const a of document.querySelectorAll('#tabs a')) if (a.hash === `#${route.name}`) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  document.title = `${TITLES[route.name]} - 众议院管理台`;
  const box = section(route.name);
  render();
  box.classList.add('enter');
  scrollTo(0, 0);
  if (moved) box.querySelector('h1')?.focus({ preventScroll: true });
}
addEventListener('hashchange', () => {
  const from = route.name;
  route = readRoute();
  if (!desk.state || $('desk').hidden) return;
  if (from === route.name) render(); else show();
});

/* ---- Signing in ---- */
/** How one may come in is asked anew each time: the blog account may have changed meanwhile. */
async function showGate() {
  const session = await attempt(() => request('GET', 'session'));
  if (!session || session.signedIn) return; // a late answer to somebody who is in again already
  const { configured, blog } = session;
  closeDialog();
  finder.close();
  $('desk').hidden = true;
  $('gate').hidden = false;
  $('login').hidden = !configured;
  $('setup').hidden = configured;
  const account = blog?.account;
  const form = $('login');
  form.dataset.account = account && !blog.boundTo ? account.username : '';
  const bind = form.querySelector('.bind');
  bind.hidden = !form.dataset.account;
  bind.querySelector('span').textContent = account ? `绑定博客账号 ${account.displayName}，以后不用输密码` : '';
  form.bind.checked = location.hash === '#blog';
  $('by-account').hidden = !blog?.boundTo;
  $('by-account').textContent = blog?.boundTo ? `以 ${blog.boundTo} 进入` : '';
  $('by-blog').hidden = !blog;
  $('by-blog').textContent = account ? '换博客账号（先在博客里退出）' : '用博客账号登录';
  if (configured) (blog?.boundTo ? $('by-account') : form.password).focus();
}
connect({
  onsignedout: showGate,
  onstate: () => {
    if (!$('desk').hidden) { render(); return; }
    $('gate').hidden = true;
    $('desk').hidden = false;
    show({ moved: false });
    names.watch();
  },
});
$('login').addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = e.target;
  const error = form.querySelector('.error');
  const button = form.querySelector('button');
  error.hidden = true;
  button.disabled = true;
  try {
    const wanted = form.bind.checked && form.dataset.account;
    await request('POST', 'login', { password: form.password.value, ...(wanted && { bind: wanted }) });
    form.reset();
    await enter();
    if (wanted) toast('已绑定，下次用博客账号就能进来');
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
    form.password.select();
  } finally { button.disabled = false; }
});
/** Back from the blog the address says #blog, which is no section. */
async function enter() {
  if (location.hash === '#blog') history.replaceState(null, '', '/console');
  await request('GET', 'state');
}
const byAccount = () => attempt(async () => { await request('POST', 'login/account'); await enter(); });
$('by-account').addEventListener('click', byAccount);
$('logout').addEventListener('click', () => attempt(async () => { await request('POST', 'logout'); await showGate(); }));
$('open-finder').addEventListener('click', () => finder.open());

// What visitors sent in meanwhile shows up when the editor comes back to this tab.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || $('desk').hidden || document.querySelector('dialog[open]')) return;
  request('GET', 'state').catch(() => {});
});

(async () => {
  const session = await attempt(() => request('GET', 'session'));
  if (!session) return;
  if (session.signedIn) await attempt(enter);
  else if (location.hash === '#blog' && session.blog?.boundTo) { if (!await byAccount().then(() => desk.state)) await showGate(); } else await showGate();
})();
