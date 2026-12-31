// Renames: their section, and the UUID and former-name fields in a member's dialog.
import { el } from '../common.js';
import { desk, request } from './desk.js';
import { attempt, toast, viewHead } from './ui.js';

const POLL_MS = 1500;
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const day = (ms) => new Date(ms).toLocaleDateString('zh-CN', { month: 'long', day: 'numeric' });
const time = (ms) => new Date(ms).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
const link = (text) => el('a.btn', { target: '_blank', rel: 'noopener', text });
export const nameMc = (uuid, name) => (uuid ? `https://namemc.com/profile/${uuid}` : `https://namemc.com/search?q=${encodeURIComponent(name)}`);

export function setupNames({ box, editMember, onchange }) {
  const status = el('p', { role: 'status' });
  const button = el('button.btn.primary', { type: 'button', text: '现在检查', 'data-key': 'check-names', onclick: () => begin() });
  const rows = el('dl.names');
  const empty = el('p.vacant', { text: '没有要处理的，最近也没有人改名。' });
  box.append(viewHead('玩家改名', status, button), rows, empty);

  let running = null;
  let report;
  let timer = null;
  let asked = 0; // when the button was pressed; 0 when the server started the check itself

  const seats = () => new Map(desk.state.factions.flatMap((faction) => faction.members.map((member) => [member.id, { member, faction }])));
  const chip = ({ member, faction }, text = member.name) => el('button.quiet', { type: 'button', text, 'aria-label': `编辑 ${member.name}`, onclick: () => editMember(member, faction) });

  const summary = () => {
    if (running) return running.total ? `正在检查，已查 ${running.done}/${running.total} 人。` : '正在检查。';
    if (!report) return '还没有检查过。网站启动后会自动检查，之后每天一次。';
    const when = `上次检查：${day(report.checkedAt)} ${time(report.checkedAt)}。`;
    if (!report.reason) return `${when}查了 ${report.total} 人，每天自动检查一次。`;
    const why = report.reason === 'limited' ? 'Mojang 暂时限制了查询' : '有的查询没有成功';
    return `${when}${why}，还差 ${report.failed.length} 人，${report.retryAt ? `${time(report.retryAt)} 后自动继续。` : '明天再查。'}`;
  };

  /** Entries that were dealt with since the check are left out. */
  const conflictsIn = (all) => (report?.conflicts ?? []).map((c) => ({ ...c, seat: all.get(c.id), holder: all.get(c.holderId) }))
    .filter((c) => c.seat?.member.name === c.from && c.holder && same(c.holder.member.name, c.to));

  function draw() {
    button.disabled = Boolean(running);
    status.textContent = summary();
    const all = seats();
    const byUuid = (uuids = []) => [...all.values()].filter((s) => uuids.includes(s.member.uuid));
    const conflicts = conflictsIn(all);
    const groups = [
      ['需要处理', conflicts.map((c) => el('span.names-conflict', {}, chip(c.seat), ` 现在叫 ${c.to}，但名单里已有 `, chip(c.holder),
        c.holder.member.uuid === c.seat.member.uuid ? '，两席是同一个账号，请删掉一席。' : '，请核对后改掉其中一个。'))],
      ['最近改名', (report?.renames ?? []).map((r) => el('span.names-change', {}, el('span', { text: r.from }), ' → ', all.has(r.id) ? chip(all.get(r.id), r.to) : r.to, el('small', { text: day(r.at) })))],
      ['账号不存在', byUuid(report?.missing).map((s) => chip(s))],
      ['还没查到', running ? [] : byUuid(report?.failed).map((s) => chip(s))],
      ['没有 UUID，无法跟踪', [...all.values()].filter((s) => !s.member.uuid).map((s) => chip(s))],
    ].filter(([, items]) => items.length);
    rows.replaceChildren(...groups.flatMap(([label, items]) => [el(label === '需要处理' ? 'dt.urgent' : 'dt', { text: label }), el('dd', {}, ...items)]));
    empty.hidden = groups.length > 0 || Boolean(running);
    onchange();
  }

  async function follow(first) {
    clearTimeout(timer);
    const wasRunning = Boolean(running);
    const answer = first ?? await attempt(() => request('GET', 'names'));
    if (!answer) { running = null; draw(); return; }
    ({ running, report } = answer);
    draw();
    if (running) { timer = setTimeout(follow, POLL_MS); return; }
    if (!wasRunning) return;
    await attempt(() => request('GET', 'state'));
    if (asked && report) {
      const changed = report.renames.filter((r) => r.at >= asked);
      const rest = report.failed.length ? `，还有 ${report.failed.length} 人没查到` : '';
      toast(changed.length ? `${changed.length} 人改了名：${changed.map((r) => `${r.from} → ${r.to}`).join('、')}${rest}` : `没有人改名${rest}`, { bad: Boolean(rest) });
    }
    asked = 0;
  }
  async function begin() {
    button.disabled = true;
    const answer = await attempt(() => request('POST', 'names/check'));
    if (!answer) { button.disabled = false; return; }
    asked = answer.now;
    follow(answer);
  }

  return {
    render: draw,
    begin,
    /** Asks once how things stand; from then on only while a check is running. */
    watch() { if (report === undefined) { report = null; follow(); } },
    overview: () => ({ running: Boolean(running), text: summary(), urgent: conflictsIn(seats()).length, recent: report?.renames?.[0] ?? null, untracked: [...seats().values()].filter((s) => !s.member.uuid).length }),
  };
}

/** Dialog parts for one member; `patch()` is what they add to the saved change. */
export function nameFields(member, uuid) {
  const dropped = new Set();
  const form = () => uuid.form;
  const note = el('p.note', { hidden: true });
  const check = link('在 NameMC 核对');
  const refresh = () => {
    const name = form().name.value.trim();
    const id = uuid.value.replace(/-/g, '').trim().toLowerCase();
    check.href = nameMc(id, name);
    // The same rule the server applies when it saves.
    note.hidden = !id || (member.uuid && member.uuid !== id) || same(name, member.name);
    note.textContent = `保存后，“${member.name}”会记为曾用名。`;
  };
  const current = el('button.btn', { type: 'button', text: '按 UUID 查现在的 ID', onclick: async () => {
    current.disabled = true;
    const found = await attemptIn(note, () => request('GET', `names/profile?uuid=${encodeURIComponent(uuid.value.trim())}`));
    current.disabled = false;
    if (!found) return;
    form().name.value = found.name;
    uuid.value = found.uuid;
    refresh();
  } });
  const former = (member.formerNames ?? []).map((name) => {
    const toggle = el('button.quiet', { type: 'button', text: '删除', 'aria-label': `删除曾用名 ${name}`, onclick: () => {
      const drop = !dropped.delete(name);
      if (drop) dropped.add(name);
      item.classList.toggle('dropped', drop);
      toggle.textContent = drop ? '恢复' : '删除';
      toggle.setAttribute('aria-label', `${toggle.textContent}曾用名 ${name}`);
    } });
    const item = el('li', {}, el('span', { text: name }), toggle);
    return item;
  });
  return {
    nodes: [
      el('div.names-tools', {}, current, check), note,
      former.length > 0 && el('div', {}, el('p', { text: '曾用名' }), el('ul.former', {}, ...former)),
    ],
    ready() { form().addEventListener('input', refresh); refresh(); },
    refresh,
    patch: () => (dropped.size ? { forgetNames: [...dropped] } : {}),
  };
}

/** Errors go beside the button: a toast would sit behind the dialog's backdrop. */
async function attemptIn(note, work) {
  try { return await work(); } catch (error) { note.textContent = error.message; note.hidden = false; return null; }
}
