// Claims on members: sent by visitors with a blog account. The plain ones may take effect by themselves, the rest is decided here.
import { accountFace } from '../account-face.js';
import { el, face, readable } from '../common.js';

export function createClaims({ request, attempt, toast, openDialog, field, factionOptions }) {
  const box = document.getElementById('claims');
  let listOpen = false;

  const decide = (claim, change) => request('PATCH', `claims/${claim.id}`, change);
  const when = (at) => new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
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

  const row = (claim, state, rivals, ...buttons) => {
    const faction = state.factions.find((f) => f.id === claim.member?.factionId);
    const typed = claim.member && claim.member.name.toLowerCase() !== claim.name.toLowerCase() ? `，提交时叫 ${claim.name}` : '';
    const where = (faction ? faction.name : claim.verifiedBy ? '现在不在席' : '不在席，申请入席') + (claim.verifiedBy === 'auto' ? '，自动批准' : '');
    return el('li', { vars: { 'tint-text': faction ? readable(faction.color) : 'var(--key)' } },
      el('div.claimant', {}, accountFace(claim, 34), el('p', {}, el('strong', { text: claim.displayName }), el('small', { text: `@${claim.username}` }))),
      el('div.claimed', {}, face(claim.member ?? {}, 34), el('p', {}, el('strong', { text: nameOf(claim) }), el('small', { text: where + typed }), rivals > 0 && el('small.rivals', { text: `还有 ${rivals} 人在申请，批准一个会拒绝其余` }))),
      el('time', { text: when(claim.at) }),
      el('div.verdict', {}, ...buttons));
  };
  const button = (kind, text, label, onclick) => el(`button.${kind}`, { type: 'button', text, 'aria-label': label, onclick });

  async function setAuto({ currentTarget: tick }) {
    const auto = tick.checked;
    if (await attempt(() => request('PATCH', 'claims', { auto }))) toast(auto ? '已开启，之后的认领自动批准' : '已关闭，之后的认领等你审核');
    else tick.checked = !auto;
  }
  const note = (auto, waiting) => {
    if (waiting) return `${auto ? '这些没有自动批准：ID 不在席、有人争，或者账号换过人、被拒绝或解除过。' : ''}ID 是对方自己填的。批准前请在游戏里或群里确认是本人。`;
    return auto ? '没有待审核的申请。认领在席成员会马上生效，发现冒认可以在下面解除。' : '没有待审核的申请。';
  };

  // New claims show up when the editor comes back to this tab.
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || document.getElementById('desk').hidden || document.querySelector('dialog[open]')) return;
    request('GET', 'state').catch(() => {});
  });

  return {
    render({ enabled, auto, pending, approved }, state) {
      const byItself = approved.filter((c) => c.verifiedBy === 'auto').length;
      const focused = document.activeElement?.id === 'auto-approve';
      box.hidden = !enabled && !pending.length && !approved.length;
      box.replaceChildren(...[
        el('div.claims-head', {},
          el('h2', {}, '认领申请', pending.length > 0 && el('span.waiting', { text: `${pending.length} 条待审核` })),
          el('label.auto', {}, el('input', { type: 'checkbox', id: 'auto-approve', checked: auto, onchange: setAuto }), '自动批准')),
        el('p.note', { text: note(auto, pending.length > 0) }),
        pending.length > 0 && el('ul', {}, ...pending.map((c) => row(c, state, c.member ? pending.filter((o) => o !== c && o.member?.id === c.member.id).length : 0,
          c.member
            ? button('btn.primary', '批准', `批准 ${c.username} 认领 ${nameOf(c)}`, () => approve(c))
            : button('btn.primary', '安排入席', `批准 ${c.name} 入席`, () => seat(c)),
          button('btn.danger', '拒绝', `拒绝 ${c.username} 对 ${nameOf(c)} 的申请`, () => refuse(c, 'reject'))))),
        approved.length > 0 && el('details', { open: listOpen, ontoggle: (e) => { listOpen = e.currentTarget.open; } },
          el('summary', { text: `已认领 ${approved.length} 人${byItself ? `，其中自动批准 ${byItself} 人` : ''}` }),
          el('ul', {}, ...approved.map((c) => row(c, state, 0, button('btn.danger', '解除', `解除 ${c.username} 对 ${nameOf(c)} 的认领`, () => refuse(c, 'revoke')))))),
      ].filter(Boolean));
      if (focused) document.getElementById('auto-approve').focus();
    },
  };
}
