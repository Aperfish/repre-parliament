// What waits for an editor's word: claims on members and machines, both sent in by visitors with a blog account. The
// plain claims may take effect by themselves; the rest is decided here.
import { accountFace } from '../account-face.js';
import { el, face, readable } from '../common.js';
import { desk, request } from './desk.js';
import { factionOptions } from './members.js';
import { attempt, button, field, openDialog, toast, viewHead, when } from './ui.js';

export function setupReview({ box, machines }) {
  let filter = '';
  const decide = (claim, change) => request('PATCH', `claims/${claim.id}`, change);
  const nameOf = (claim) => claim.member?.name ?? claim.name;

  async function approve(claim) {
    const done = await attempt(() => decide(claim, { action: 'approve', memberId: claim.member.id }));
    if (done) toast(`已批准 ${claim.username} 认领 ${nameOf(claim)}`);
    else attempt(() => request('GET', 'state')); // the list was out of date
  }
  const seat = (claim) => openDialog(`让 ${claim.name} 入席`, [
    field('派系', el('select', { name: 'factionId' }, ...factionOptions())),
    !claim.uuid && el('p.note', { text: '提交时没查到这个 ID 的正版账号，批准时会再查一次。仍查不到就用默认头像。' }),
  ].filter(Boolean), {
    save: '批准入席',
    onsave: async (form) => { await decide(claim, { action: 'approve', memberId: null, factionId: form.factionId.value }); toast(`${claim.name} 已入席`); },
  });
  const refuse = (claim, action) => openDialog(action === 'reject' ? `拒绝 ${claim.username} 对 ${nameOf(claim)} 的申请` : `解除 ${claim.username} 对 ${nameOf(claim)} 的认领`, [
    field('理由，可以不填', el('textarea', { name: 'reason', rows: 3, maxlength: 200 }), '对方登录后能看到。'),
    action === 'revoke' && el('p.note', { text: '席位和简介都会保留，对方不能再修改。' }),
  ].filter(Boolean), {
    save: action === 'reject' ? '拒绝' : '解除认领',
    onsave: async (form) => { await decide(claim, { action, reason: form.reason.value }); toast(action === 'reject' ? '已拒绝' : '已解除认领'); },
  });
  const accept = (c) => (c.member
    ? button('btn.primary', '批准', `批准 ${c.username} 认领 ${nameOf(c)}`, () => approve(c))
    : button('btn.primary', '安排入席', `批准 ${c.name} 入席`, () => seat(c)));

  /** Everything that waits, the oldest first, in the few words the first page has room for. */
  const queue = () => [
    ...desk.claims.pending.map((c) => ({ at: c.at, who: c, what: c.member ? `认领 ${c.member.name}` : `${c.name} 申请入席`, action: accept(c) })),
    ...desk.requests.map((r) => ({ at: r.at, who: r, what: `登记机器“${r.machine.name}”`, action: button('btn.primary', '查看', `查看并批准 ${r.machine.name}`, () => machines.review(r)) })),
  ].sort((a, b) => a.at - b.at);
  const count = () => desk.claims.pending.length + desk.requests.length;

  const claimRow = (claim, rivals, ...buttons) => {
    const faction = desk.state.factions.find((f) => f.id === claim.member?.factionId);
    const typed = claim.member && claim.member.name.toLowerCase() !== claim.name.toLowerCase() ? `，提交时叫 ${claim.name}` : '';
    const where = (faction ? faction.name : claim.verifiedBy ? '现在不在席' : '不在席，申请入席') + (claim.verifiedBy === 'auto' ? '，自动批准' : '');
    return el('li', { vars: { 'tint-text': faction ? readable(faction.color) : 'var(--paper)' } },
      el('div.person', {}, accountFace(claim, 36), el('p', {}, el('strong', { text: claim.displayName }), el('small', { text: `@${claim.username}` }))),
      el('div.person.claimed', {}, face(claim.member ?? {}, 36), el('p', {}, el('strong', { text: nameOf(claim) }), el('small', { text: where + typed }), rivals > 0 && el('small.warn', { text: `还有 ${rivals} 人在申请，批准一个会拒绝其余` }))),
      el('time', { text: when(claim.at) }), el('div.verdict', {}, ...buttons));
  };
  const requestRow = (r) => {
    const same = machines.twin(r.machine);
    return el('li', {},
      el('div.person', {}, accountFace(r, 36), el('p', {}, el('strong', { text: r.displayName }), el('small', { text: `@${r.username}` }))),
      el('div.person', {}, ...machines.about(r.machine, same && el('small.warn', { text: `可能和已登记的“${same.name}”是同一台` }))),
      el('time', { text: when(r.at) }),
      el('div.verdict', {}, button('btn.danger', '拒绝', `拒绝 ${r.machine.name}`, () => machines.refuse(r)), button('btn.primary', '查看并批准', `查看并批准 ${r.machine.name}`, () => machines.review(r))));
  };

  async function setAuto({ currentTarget: tick }) {
    const auto = tick.checked;
    if (await attempt(() => request('PATCH', 'claims', { auto }))) toast(auto ? '已开启，之后的认领自动批准' : '已关闭，之后的认领等你审核');
    else tick.checked = !auto;
  }

  const list = el('ul.queue');
  const drawApproved = () => {
    const s = filter.trim().toLowerCase();
    const found = desk.claims.approved.filter((c) => [c.displayName, c.username, nameOf(c)].some((name) => name.toLowerCase().includes(s)));
    list.replaceChildren(...found.map((c) => claimRow(c, 0, button('btn.danger', '解除', `解除 ${c.username} 对 ${nameOf(c)} 的认领`, () => refuse(c, 'revoke')))));
    list.hidden = !found.length;
  };
  const search = el('input', { type: 'search', placeholder: '筛选账号或成员', 'aria-label': '筛选已认领', autocomplete: 'off', spellcheck: 'false', oninput: () => { filter = search.value; drawApproved(); } });

  return {
    queue, count,
    render() {
      const { enabled, auto, pending, approved } = desk.claims;
      const byItself = approved.filter((c) => c.verifiedBy === 'auto').length;
      const typing = document.activeElement === search;
      const rivals = (c) => (c.member ? pending.filter((o) => o !== c && o.member?.id === c.member.id).length : 0);
      box.replaceChildren(...[
        viewHead('审核', count() ? `${count()} 条在等你处理。` : '都处理完了，没有待审核的申请。',
          (enabled || pending.length > 0 || approved.length > 0) && el('label.switch', {}, el('input', { type: 'checkbox', role: 'switch', checked: auto, onchange: setAuto, 'data-key': 'auto-approve' }), el('span', { text: '认领自动批准' }))),
        pending.length > 0 && el('section.block', {}, el('h2', {}, '认领成员', el('b', { text: pending.length })),
          el('p.note', { text: `${auto ? '这些没有自动批准：ID 不在席、有人争，或者账号换过人、被拒绝或解除过。' : ''}ID 是对方自己填的。批准前请在游戏里或群里确认是本人。` }),
          el('ul.queue', {}, ...pending.map((c) => claimRow(c, rivals(c), button('btn.danger', '拒绝', `拒绝 ${c.username} 对 ${nameOf(c)} 的申请`, () => refuse(c, 'reject')), accept(c))))),
        desk.requests.length > 0 && el('section.block', {}, el('h2', {}, '登记机器', el('b', { text: desk.requests.length })), el('ul.queue', {}, ...desk.requests.map(requestRow))),
        approved.length > 0 && el('section.block', {}, el('h2', {}, '已认领', el('b', { text: approved.length })),
          el('div.tools', {}, search, el('p.note', { text: `${byItself ? `其中自动批准 ${byItself} 人。` : ''}发现冒认可以随时解除。` })), list),
      ].filter(Boolean));
      drawApproved();
      if (typing) search.focus();
    },
  };
}
