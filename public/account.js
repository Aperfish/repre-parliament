// Signing in with a blog account and claiming one's own seat. Renders into #account and a dialog of its own.
import { accountFace } from './account-face.js';
import { el, face, readable } from './common.js';

const slot = document.getElementById('account');
const HERE = location.pathname.startsWith('/machines') ? 'from=machines' : ''; // the page to come back to
const dialog = el('dialog.account-dialog', { 'aria-labelledby': 'account-title' });
const PROBLEMS = {
  expired: '登录没有完成：等得太久，或者这个链接已经用过。请再登录一次。',
  unavailable: '暂时连不上博客，没能登录。请过一会儿再试。',
  refused: '这个博客账号不能登录，可能已被停用。',
};
const BIO_MAX = 600;

let account = null;
let house = null; // name in lower case -> { member, faction }
let stale = false; // something public changed, so the page behind the dialog is out of date

async function request(method, action = '', body) {
  let res;
  try {
    res = await fetch(`/api/account${action && `/${action}`}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body && JSON.stringify(body) });
  } catch { throw new Error('连不上服务器，请检查网络后重试。'); }
  const data = await res.json().catch(() => ({ error: `服务器返回了意外的内容（${res.status}）` }));
  if (res.ok) { account = data; drawButton(); return; }
  if (res.status === 401) { account = { enabled: true, blogs: account.blogs, auto: account.auto, signedIn: false }; drawButton(); draw(data.error); }
  throw new Error(data.error);
}

/** The seats as they are now; the page itself may have been open for hours. */
async function loadHouse() {
  try {
    const { factions } = await (await fetch('/api/parliament')).json();
    house = new Map(factions.flatMap((faction) => faction.members.map((member) => [member.name.toLowerCase(), { member, faction }])));
    dialog.querySelector('form.claim')?.dispatchEvent(new Event('input'));
  } catch { /* the server checks again anyway */ }
}

/* ---- The button in the header ---- */
function drawButton() {
  const { user, claim } = account;
  dispatchEvent(new CustomEvent('account', { detail: account })); // for the page around it
  slot.hidden = false;
  slot.replaceChildren(el('button.btn.account-button', { type: 'button', 'aria-haspopup': 'dialog', onclick: () => open() },
    user && accountFace(user, 22),
    el('span', { text: user ? user.displayName : '登录' }),
    claim?.status === 'pending' && el('small', { text: '待审核' })));
}

/* ---- Pieces of the dialog ---- */
const button = (text, onclick, kind = '') => el(`button.btn${kind}`, { type: 'button', text, onclick });
const day = (at) => new Date(at).toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
const seat = ({ name, member }) => el('div.account-seat', member ? { vars: { 'tint-text': readable(member.faction.color) } } : {},
  face(member ?? {}, 48),
  el('div', {}, el('p.id', { text: name }), member && el('p.side', { text: member.faction.name }), member?.title && el('p.office', { text: member.title })));

/** Runs a request from a button or form, keeps it from being sent twice and shows what went wrong next to it. */
async function run(origin, work) {
  const controls = [...origin.querySelectorAll('button'), ...(origin.matches('button') ? [origin] : [])];
  const error = dialog.querySelector('.error');
  error.hidden = true;
  controls.forEach((c) => { c.disabled = true; });
  try { await work(); return true; } catch (problem) {
    const box = dialog.querySelector('.error');
    box.textContent = problem.message;
    box.hidden = false;
    return false;
  } finally { controls.forEach((c) => { c.disabled = false; }); }
}
/** Giving something up takes a second press on the same button. */
function giveUp(label, sure, work) {
  let asked = false;
  const node = button(label, async () => {
    if (!asked) { asked = true; node.textContent = sure; return; }
    if (await run(node, work)) draw();
  }, '.danger');
  node.addEventListener('blur', () => { asked = false; node.textContent = label; });
  return node;
}

function signedOut() {
  const [main, ...others] = account.blogs;
  const login = (...query) => `/auth/login?${[...query, HERE].filter(Boolean).join('&')}`;
  return [
    el('p', { text: account.auto ? '用博客账号登录，认领自己的游戏 ID，就能写自己席位上的简介。' : '用博客账号登录，填上自己的游戏 ID。管理员核对是你本人后，你就能写自己席位上的简介。' }),
    el('a.btn.primary', { href: login(), target: '_top', text: '用博客账号登录' }),
    el('p.account-links', {},
      el('a', { href: login('to=signup'), target: '_top', text: '注册博客账号' }),
      ...others.map((host) => el('a', { href: login(`via=${encodeURIComponent(host)}`), target: '_top', text: `从 ${host} 登录` }))),
    el('p.note', { text: `登录在 ${main} 上进行，密码不经过这里。这里只记下用户名、显示名和头像。席位上只显示“已认领”，不显示是谁。` }),
  ];
}

function claimForm(last) {
  const input = el('input', { name: 'name', required: true, autofocus: true, maxlength: 32, autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', 'aria-describedby': 'claim-hint' });
  const hint = el('p.hint', { id: 'claim-hint', 'aria-live': 'polite' });
  const send = el('button.btn.primary', { text: '提交认领' });
  const form = el('form.claim', {}, el('label', {}, '你的游戏 ID', input), hint, send);
  const look = () => {
    const name = input.value.trim();
    const found = house?.get(name.toLowerCase());
    const taken = Boolean(found?.member.claimed);
    send.disabled = taken;
    send.textContent = name && house && !found ? '申请入席' : '提交认领';
    hint.classList.toggle('bad', taken);
    if (!name) hint.textContent = '不分大小写。';
    else if (taken) hint.textContent = `${found.member.name} 已被其他账号认领。如果这是你的 ID，请联系管理员。`;
    else if (found) hint.textContent = `${found.member.name} 在席，属于${found.faction.name}。`;
    else if (house) hint.textContent = '这个 ID 还不在席。提交后会申请入席，派系由管理员安排。';
    else hint.textContent = '';
  };
  form.addEventListener('input', look);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!(await run(form, () => request('POST', 'claim', { name: input.value.trim() })))) { look(); return; }
    draw();
    if (account.claim?.status !== 'approved') return;
    stale = true;
    dialog.querySelector('.saved').textContent = '认领已生效，现在可以写简介了。';
  });
  look();
  const why = last && [
    last.status === 'rejected' ? `你对 ${last.name} 的申请没有通过。` : `管理员解除了你对 ${last.name} 的认领。`,
    last.reason && `理由：${last.reason}`,
  ].filter(Boolean).join('');
  return [
    why ? el('p.account-notice', { text: why }) : el('p', { text: account.auto ? '填上你在服务器里用的 ID，在席的一般马上生效。请只认领自己的，每个账号认领一个。' : '填上你在服务器里用的 ID，由管理员核对后生效。每个账号认领一个。' }),
    form,
  ];
}

function pending(claim) {
  return [
    seat(claim),
    el('p', { text: `${claim.member ? '认领' : '入席申请'}已在 ${day(claim.createdAt)} 提交，等管理员核对。${claim.member ? '' : '批准时会安排派系。'}` }),
    el('div.account-foot', {}, giveUp('取消申请', '确定取消', () => request('DELETE', 'claim'))),
  ];
}

function approved(claim) {
  const leave = giveUp('解除认领', '确定解除', async () => { await request('DELETE', 'claim'); stale = true; loadHouse(); });
  if (!claim.member) {
    return [
      seat(claim),
      el('p', { text: '你认领的成员现在不在席。席位恢复后会自动接上，也可以解除认领，换一个 ID。' }),
      el('div.account-foot', {}, leave),
    ];
  }
  const bio = el('textarea', { name: 'bio', rows: 5, maxlength: BIO_MAX, placeholder: '写点想让别人看到的话' });
  bio.value = claim.member.bio;
  const count = el('span.count');
  const saved = el('p.saved', { role: 'status' });
  const form = el('form', {},
    el('label', {}, el('span.label', {}, '简介', count), bio),
    saved,
    el('div.account-foot', {}, leave, el('button.btn.primary', { text: '保存简介' })));
  const tally = () => { count.textContent = `${[...bio.value].length} / ${BIO_MAX}`; };
  bio.addEventListener('input', () => { tally(); saved.textContent = ''; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!(await run(form, () => request('PUT', 'bio', { bio: bio.value })))) return;
    stale = true;
    saved.textContent = '已保存。关闭这个窗口后，席位上就会更新。';
  });
  tally();
  return [seat(claim), form, el('p.note', { text: '职务和派系由管理员设置。' })];
}

function draw(problem, notice) {
  const { signedIn, user, claim } = account;
  const body = !signedIn ? signedOut()
    : claim?.status === 'pending' ? pending(claim)
      : claim?.status === 'approved' ? approved(claim)
        : claimForm(claim);
  dialog.replaceChildren(
    el('header', {}, el('h2', { id: 'account-title', text: !signedIn ? '登录' : claim?.status === 'approved' ? '我的席位' : '认领席位' }),
      el('button.account-close', { type: 'button', 'aria-label': '关闭', text: '×', onclick: () => dialog.close() })),
    el('div.account-body', {},
      signedIn && el('div.account-user', {}, accountFace(user, 40),
        el('p', {}, el('strong', { text: user.displayName }), el('small', { text: `@${user.username}` })),
        button('退出登录', async (e) => { if (await run(e.currentTarget, () => request('POST', 'logout'))) draw(); })),
      el('p.error', { role: 'alert', hidden: !problem, text: problem }),
      notice && el('p.account-notice', { text: notice }),
      ...body),
  );
}
function open(problem, notice) {
  draw(problem, notice);
  if (!dialog.open) dialog.showModal();
  loadHouse();
}
dialog.addEventListener('close', () => { if (stale) location.reload(); });
addEventListener('login', ({ detail }) => { if (account?.enabled) open(undefined, detail); });

/* ---- Start ---- */
document.body.append(dialog);
const [, word, why] = location.hash.match(/^#(account|login)(?:=(\w+))?$/) ?? [];
if (word) history.replaceState(null, '', location.pathname + location.search);
request('GET').then(() => {
  if (!account.enabled) slot.hidden = true;
  else if (word) open(why === 'expired' && account.signedIn ? undefined : PROBLEMS[why]); // going back in the history ends up here too
}, () => { /* the house works without accounts */ });
