// Ctrl+K: finds any member, machine or notice by a few letters, and does what the buttons do without looking for them.
import { el, emblem, face } from '../common.js';
import { icon } from '../items.js';
import { openKeys } from './agents.js';
import { desk } from './desk.js';

const SHOWN = 12;

export function setupFinder({ members, machines, notices, names, settings, go }) {
  const dialog = document.getElementById('finder');
  const typed = el('input', { type: 'text', role: 'combobox', 'aria-expanded': 'true', 'aria-controls': 'found', 'aria-label': '搜索成员、机器、公告或操作', placeholder: '成员、机器、公告，或要做的事', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', enterkeyhint: 'go' });
  const list = el('ul', { id: 'found', role: 'listbox', 'aria-label': '结果' });
  const none = el('p.vacant', { hidden: true, text: '没有找到。' });
  dialog.append(typed, list, none);
  let found = [];
  let at = 0;

  const actions = () => [
    ['添加成员', '新成员 加人', () => members.add()], ['登记机器', '新增机器', () => machines.add()], ['发布公告', '新公告', () => notices.edit()],
    ['现在检查改名', '改名', () => { go('names'); names.begin(); }], ['新增派系', '', () => members.editFaction()], ['新增区域', '', () => machines.editZone()], ['登记 PHome', '传送点', () => machines.editPhome()],
    ['导出数据', '备份 json', settings.exportData], ['导出议会图', 'svg', settings.exportDrawing], ...(desk.me.owner ? [['协管密码', '权限 帮手', settings.openHelpers], ['连接 Halo 的 MCP', 'agent 密钥', settings.openAgent]] : []),
    ['去审核', '认领 申请', () => go('review')], ['Agent 密钥', 'mcp 连接 ai', openKeys], ['看操作记录', '撤销 谁改的', () => go('changes')], ['去设置', '排布 标题', () => go('settings')],
  ].map(([name, also, run]) => ({ name, also, kind: '操作', run }));
  const everything = () => {
    const { factions, machines: works, zones, phomes, notices: news } = desk.state;
    return [
      ...factions.flatMap((f) => f.members.map((m) => ({ name: m.name, also: [m.title, ...(m.formerNames ?? [])].join(' '), kind: f.name, picture: () => face(m, 24), run: () => members.editMember(m, f) }))),
      ...actions(),
      ...factions.map((f) => ({ name: f.name, also: '', kind: '派系', picture: () => emblem(f), run: () => go(`members/${f.id}`) })),
      ...works.map((m) => ({ name: m.name, also: m.items.join(' '), kind: '机器', picture: () => icon(m.items[0], 24), run: () => machines.edit(m) })),
      ...zones.map((z) => ({ name: z.name, also: '', kind: '区域', run: () => machines.editZone(z) })),
      ...phomes.map((p) => ({ name: p.name, also: p.note, kind: 'PHome', run: () => machines.editPhome(p) })),
      ...news.map((n) => ({ name: n.title, also: n.day, kind: '公告', run: () => notices.edit(n) })),
    ];
  };
  const rank = (one, s) => { const name = one.name.toLowerCase(); return name === s ? 0 : name.startsWith(s) ? 1 : name.includes(s) ? 2 : one.also.toLowerCase().includes(s) ? 3 : 9; };

  function mark(next) {
    at = next;
    [...list.children].forEach((node, i) => node.setAttribute('aria-selected', String(i === at)));
    if (found.length) typed.setAttribute('aria-activedescendant', `found-${at}`); else typed.removeAttribute('aria-activedescendant');
    list.children[at]?.scrollIntoView({ block: 'nearest' });
  }
  function draw() {
    const s = typed.value.trim().toLowerCase();
    found = s ? everything().map((one) => [rank(one, s), one]).filter(([r]) => r < 9).sort(([a], [b]) => a - b).slice(0, SHOWN).map(([, one]) => one) : actions();
    list.replaceChildren(...found.map((one, i) => el('li', { id: `found-${i}`, role: 'option', onclick: () => run(one), onpointermove: () => { if (at !== i) mark(i); } }, el('span.pic', {}, one.picture?.()), el('span', { text: one.name }), el('small', { text: one.kind }))));
    list.hidden = !found.length;
    none.hidden = found.length > 0;
    mark(0);
  }
  function run(one) { dialog.close(); one.run(); }
  typed.addEventListener('input', draw);
  typed.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step && found.length) { e.preventDefault(); mark((at + step + found.length) % found.length); }
    if (e.key === 'Enter' && found[at]) { e.preventDefault(); run(found[at]); }
  });
  dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });

  const open = () => { if (dialog.open || document.getElementById('dialog').open) return; typed.value = ''; draw(); dialog.showModal(); typed.focus(); };
  addEventListener('keydown', (e) => {
    if (document.getElementById('desk').hidden) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); if (dialog.open) dialog.close(); else open(); }
  });
  return { open, close: () => dialog.close() };
}
