// The console: signing in, the sections and the way between them. Each section draws itself from desk.js.
import { desk, connect, request } from './desk.js';
import { setupFinder } from './finder.js';
import { setupHome } from './home.js';
import { setupMachines } from './machines.js';
import { setupMembers } from './members.js';
import { setupNames } from './names.js';
import { setupNotices } from './notices.js';
import { setupReview } from './review.js';
import { setupSettings } from './settings.js';
import { attempt, closeDialog, focusKey, refocus } from './ui.js';

const $ = (id) => document.getElementById(id);
const TITLES = { home: '总览', review: '审核', members: '成员', machines: '机器', notices: '公告', names: '改名', settings: '设置' };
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
const settings = setupSettings({ box: section('settings') });
const home = setupHome({ box: section('home'), members, machines, notices, names, review, settings, go });
const views = { home, review, members, machines, notices, names, settings };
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
function showGate(configured) {
  closeDialog();
  finder.close();
  $('desk').hidden = true;
  $('gate').hidden = false;
  $('login').hidden = !configured;
  $('setup').hidden = configured;
  if (configured) $('login').password.focus();
}
connect({
  onsignedout: () => showGate(true),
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
    await request('POST', 'login', { password: form.password.value });
    form.reset();
    await request('GET', 'state');
  } catch (problem) {
    error.textContent = problem.message;
    error.hidden = false;
    form.password.select();
  } finally { button.disabled = false; }
});
$('logout').addEventListener('click', () => attempt(async () => { await request('POST', 'logout'); showGate(true); }));
$('open-finder').addEventListener('click', () => finder.open());

// What visitors sent in meanwhile shows up when the editor comes back to this tab.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || $('desk').hidden || document.querySelector('dialog[open]')) return;
  request('GET', 'state').catch(() => {});
});

(async () => {
  const session = await attempt(() => request('GET', 'session'));
  if (!session) return;
  if (session.signedIn) await attempt(() => request('GET', 'state')); else showGate(session.configured);
})();
