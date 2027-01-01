// The record of edits: who changed what, line by line, and taking a whole edit back.
import { el } from '../common.js';
import { desk, request } from './desk.js';
import { attempt, button, closeDialog, openDialog, toast, viewHead, when } from './ui.js';

const VERBS = { add: '新增', remove: '删除', change: '修改', order: '调整顺序' };
const who = (c) => ({ agent: `${c.by} · agent`, console: c.by ?? '站长', account: `访客 ${c.by}`, system: '自动' })[c.via];

export function setupChanges({ box }) {
  const rows = el('ul.list.changes');
  const empty = el('p.vacant', { text: '还没有记录。从现在起，每次改动都会记在这里。', hidden: true });
  const older = button('btn', '更早的', '更早的记录', () => load(shown.at(-1).id), 'older');
  box.append(viewHead('操作记录', '成员、机器、公告、设置和审核的每次改动，保留 180 天。点开看细节，也可以整批撤销。'), rows, empty, el('div.foot', {}, older));
  let shown = [];
  let asked = 0;

  // An import is the owner's alone to take back.
  const mayUndo = (c) => !c.undoneBy && (desk.me.owner || !c.ownerOnly);
  async function undo(c) {
    const done = await attempt(() => request('POST', 'changes/undo', { id: c.id }));
    if (done) toast(`已撤销“${c.note || c.summary}”。要恢复，撤销最新的那条记录就行。`);
  }
  const line = (l) => el('li', {},
    el('strong', { text: [`${VERBS[l.verb]}${l.what}`, l.name].filter(Boolean).join(' ') }),
    l.count && el('p', { text: `${l.count} 项换了位置` }),
    ...l.fields.map((f) => el('p', {}, f.label && el('span.label', { text: f.label }), f.from != null && el('del', { text: f.from }), f.from != null && f.to != null && ' → ', f.to != null ? el('ins', { text: f.to }) : l.verb === 'change' && el('span', { text: ' → 空' }))));
  async function open(c) {
    const answer = await attempt(() => request('GET', `changes?id=${c.id}`));
    if (!answer) return;
    const { lines } = answer.change;
    openDialog(c.note || c.summary, [
      el('p.note', { text: `#${c.id}，${when(c.at)}，${who(c)}${c.undoneBy ? '，已撤销' : ''}` }),
      el('ul.diff', {}, ...lines.map(line)),
    ], { extra: mayUndo(c) && button('btn.danger', '撤销这次改动', `撤销 ${c.note || c.summary}`, () => { closeDialog(); undo(c); }) });
  }
  function draw() {
    rows.replaceChildren(...shown.map((c) => el('li', { 'data-undone': Boolean(c.undoneBy) },
      el('button.open', { type: 'button', 'aria-label': `查看 ${c.note || c.summary}`, 'data-key': `change-${c.id}`, onclick: () => open(c) },
        el('time', { text: when(c.at) }),
        el('span', {}, el('strong', { text: c.note || c.summary }), el('small', { text: c.note && !c.undoes ? `${who(c)}，${c.summary}` : who(c) }))),
      c.undoneBy ? el('span.gone', { text: '已撤销' }) : mayUndo(c) ? button('quiet', '撤销', `撤销 ${c.note || c.summary}`, () => undo(c)) : el('span.gone', { text: '站长可撤销' }))));
  }
  async function load(before) {
    const mine = ++asked;
    const answer = await attempt(() => request('GET', `changes${before ? `?before=${before}` : ''}`));
    if (!answer || mine !== asked) return; // a later request has the newer list
    shown = before ? [...shown, ...answer.changes] : answer.changes;
    empty.hidden = shown.length > 0;
    rows.hidden = !shown.length;
    older.hidden = !answer.more;
    draw();
  }
  return { render: () => load() };
}
