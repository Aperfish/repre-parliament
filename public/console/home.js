// The first page: six large blocks, each telling how its part stands and doing the one thing most often needed there.
import { accountFace } from '../account-face.js';
import { drawChamber } from '../chamber.js';
import { el, emblem, readable } from '../common.js';
import { openKeys } from './agents.js';
import { desk, total } from './desk.js';
import { button, focusKey, refocus, when } from './ui.js';

const WAITING = 3; // applications shown here; the rest is in the section

export function setupHome({ box, members, machines, notices, names, review, settings }) {
  /** The name is the link, and it covers the block; what else can be pressed lies above it. */
  const block = (kind, path, title, ...inside) => el(`article.tile.${kind}`, {}, el('h2', {}, el('a', { href: `#${path}`, 'data-key': `tile-${path}`, text: title })), ...inside);
  const figure = (n, unit) => el('p.figure', {}, el('b', { text: n }), el('span', { text: unit }));
  const drawing = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  drawing.id = 'preview-home';
  const stage = el('div.stage', { inert: true, 'aria-hidden': 'true' }, drawing);
  const latest = (text) => el('p.latest', { text });

  function seats() {
    const { factions, settings: layout } = desk.state;
    drawChamber(drawing, { factions, settings: layout }, { names: false });
    return block('seats', 'members', '成员与派系', stage,
      el('div.below', {}, figure(total(), '席'),
        el('ul.roll', {}, ...factions.map((f) => el('li', {}, el('a', { href: `#members/${f.id}`, vars: { tint: f.color, 'tint-text': readable(f.color) } }, emblem(f), el('span', { text: f.name }), el('b', { text: f.members.length })))))),
      el('div.does', {}, button('btn.primary', '添加成员', '添加成员', () => members.add(), 'home-add'), button('btn', '新增派系', '新增派系', () => members.editFaction(), 'home-faction')));
  }
  function waiting() {
    const queue = review.queue();
    const { auto, approved, enabled } = desk.claims;
    if (!queue.length) {
      return block('review', 'review', '审核', figure(0, '条待审核'), latest(`${enabled ? `认领自动批准${auto ? '开着' : '关着'}，` : ''}已认领 ${approved.length} 人。`));
    }
    return block('review.due', 'review', '审核', figure(queue.length, '条待审核'),
      el('ul.waiting', {}, ...queue.slice(0, WAITING).map(({ who, what, at, action }) => el('li', {}, accountFace(who, 34), el('p', {}, el('strong', { text: what }), el('small', { text: `${who.displayName}，${when(at)}` })), action))),
      queue.length > WAITING && el('a.more', { href: '#review', text: `还有 ${queue.length - WAITING} 条` }));
  }
  function works() {
    const { machines: list, zones, phomes } = desk.state;
    return block('works', 'machines', '机器点位', figure(list.length, '台'),
      latest(`${zones.length} 个区域，${phomes.length} 个 PHome。`),
      el('div.does', {}, button('btn', '登记机器', '登记机器', () => machines.add(), 'home-machine'), ...machines.overview().map((f) => el('a.flag', { href: `#machines/${f.key}` }, f.name, el('b', { text: f.count })))));
  }
  function news() {
    const [last] = desk.state.notices;
    return block('news', 'notices', '公告', figure(desk.state.notices.length, '条'), latest(last ? `${last.day}　${last.title}` : '还没有发过公告。'),
      el('div.does', {}, button('btn', '发布公告', '发布公告', () => notices.edit(), 'home-notice')));
  }
  function renames() {
    const now = names.overview();
    const check = button('btn', now.running ? '检查中' : '现在检查', '检查改名', () => names.begin(), 'home-names');
    check.disabled = now.running;
    const text = now.urgent ? `有 ${now.urgent} 条 ID 冲突要处理。` : now.recent ? `最近：${now.recent.from} → ${now.recent.to}` : now.text;
    return block(now.urgent ? 'renames.alert' : 'renames', 'names', '玩家改名', el('p.latest', { role: 'status', text: now.running ? now.text : text }),
      el('div.does', {}, check, now.untracked > 0 && el('a.flag', { href: '#names' }, '无法跟踪', el('b', { text: now.untracked }))));
  }
  const setup = () => block('setup', 'settings', '设置', el('ul.shortcuts', {},
    el('li', {}, el('a', { href: '#settings/layout', text: '排布与文字' })),
    el('li', {}, button('link', 'Agent 密钥（MCP）', 'Agent 密钥（MCP）', openKeys, 'home-keys')),
    el('li', {}, button('link', '导出数据', '导出数据', settings.exportData, 'home-export')),
    desk.me.owner && el('li', {}, button('link', '协管密码', '协管密码', settings.openHelpers, 'home-helpers'))));

  return {
    render() { box.replaceChildren(el('h1.unseen', { tabindex: -1, text: '总览' }), seats(), waiting(), works(), news(), renames(), setup()); },
    /** The check for new names reports back again and again; only its own block follows. */
    renewNames() {
      const old = box.querySelector('.renames');
      if (!old) return;
      const key = focusKey();
      const fresh = renames();
      if (fresh.isEqualNode(old)) return;
      fresh.style.animation = 'none';
      old.replaceWith(fresh);
      refocus(key);
    },
  };
}
