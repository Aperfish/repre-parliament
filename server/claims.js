// Blog accounts, their sessions, and the member of the house each account has claimed.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { InputError, playerName, text } from './store.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const SESSION_MS = 7 * DAY_MS;
const KEEP_CLOSED_MS = 30 * DAY_MS;

const sha256 = (s) => createHash('sha256').update(s).digest('hex');
const fail = (message) => { throw new InputError(message); };
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export function openClaims(store) {
  const { db, sql, transaction, change, recorded } = store;
  db.exec(`
    CREATE TABLE IF NOT EXISTS accounts (
      username TEXT PRIMARY KEY, display_name TEXT NOT NULL, avatar TEXT,
      registered_at INTEGER NOT NULL, -- on the blog; tells a re-registered name from its former owner
      last_login_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS account_sessions (
      token_hash TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS claims (
      id TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE,
      name TEXT NOT NULL, uuid TEXT, member_id TEXT, -- the claim follows uuid; member_id counts only while one side has none
      status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'revoked', 'withdrawn')),
      verified_by TEXT, -- who let it through: 'admin' or 'auto'; stays when the claim ends
      reason TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL, decided_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS claims_one_per_account ON claims(username) WHERE status IN ('pending', 'approved');
    CREATE UNIQUE INDEX IF NOT EXISTS claims_one_per_member ON claims(COALESCE(uuid, member_id)) WHERE status = 'approved';
  `);
  // A member without a UUID may be given one later, by whatever part of the program: the claim takes it over.
  for (const [name, event] of [['claims_uuid_insert', 'INSERT'], ['claims_uuid_update', 'UPDATE OF uuid']]) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS ${name} AFTER ${event} ON members WHEN NEW.uuid IS NOT NULL BEGIN
      UPDATE OR IGNORE claims SET uuid = NEW.uuid WHERE member_id = NEW.id AND uuid IS NULL;
    END`);
  }

  const members = () => sql('SELECT id, faction_id, name, uuid, title, bio FROM members ORDER BY position, rowid').all();
  const withStatus = (status) => sql('SELECT claims.*, display_name, avatar FROM claims JOIN accounts USING (username) WHERE status = ? ORDER BY COALESCE(decided_at, created_at), claims.rowid').all(status);
  const byIdentity = (list, { uuid, member_id }) => (uuid && (list.find((m) => m.uuid === uuid && m.id === member_id) ?? list.find((m) => m.uuid === uuid)))
    || list.find((m) => m.id === member_id && (!uuid || !m.uuid));

  /** Map of member id -> approved claim. Claims whose member is not in the house right now are left out. */
  const holders = (list = members()) => {
    const held = new Map();
    const claims = withStatus('approved');
    // Exact UUIDs first, so a claim that only knows the seat can never displace the real owner.
    for (const claim of [...claims.filter((c) => c.uuid), ...claims.filter((c) => !c.uuid)]) {
      const member = byIdentity(list, claim);
      if (member && !held.has(member.id)) held.set(member.id, claim);
    }
    return held;
  };
  const seatOf = (claim, list = members()) => {
    if (claim.status !== 'approved') return byIdentity(list, claim) ?? list.find((m) => same(m.name, claim.name));
    const id = [...holders(list)].find(([, c]) => c.id === claim.id)?.[0];
    return list.find((m) => m.id === id);
  };
  /** The approved claim on this player, whether or not they are in the house right now. */
  const holderOf = ({ id, uuid }) => (id && holders().get(id)) || (uuid && withStatus('approved').find((c) => c.uuid === uuid)) || null;

  const openClaim = (username) => sql("SELECT * FROM claims WHERE username = ? AND status IN ('pending', 'approved')").get(username);
  const requireClaim = (id, status) => {
    const claim = sql('SELECT * FROM claims WHERE id = ?').get(String(id ?? ''));
    return claim?.status === status ? claim : fail(status === 'pending' ? '这条申请已经处理过了' : '这条认领已经解除了');
  };
  const close = (claim, status, reason = '') => sql('UPDATE claims SET status = ?, reason = ?, decided_at = ? WHERE id = ?').run(status, reason, Date.now(), claim.id);

  /** Who a typed name means: the member with that name, or the member that player's UUID belongs to. */
  const resolve = (name, player) => {
    const list = members();
    return list.find((m) => same(m.name, name)) ?? (player?.uuid ? list.find((m) => m.uuid === player.uuid) : undefined);
  };
  const check = (username, value, player) => {
    const name = playerName(value);
    const open = openClaim(username);
    if (open) fail(open.status === 'pending' ? '你已经有一条待审核的申请，要换 ID 请先取消它' : '你已经认领了成员，要换 ID 请先解除认领');
    const member = resolve(name, player);
    if (holderOf({ id: member?.id, uuid: member ? member.uuid : player?.uuid })) fail(`“${member?.name ?? name}”已被其他账号认领。如果这是你的 ID，请联系管理员。`);
    return { name, member };
  };

  const accept = (claim, member, by) => {
    sql("UPDATE claims SET status = 'approved', verified_by = ?, name = ?, uuid = ?, member_id = ?, decided_at = ? WHERE id = ?")
      .run(by, member.name, member.uuid, member.id, Date.now(), claim.id);
    for (const other of withStatus('pending')) if (seatOf(other)?.id === member.id) close(other, 'rejected', '这个 ID 已由另一个账号认领。');
  };
  /**
   * Whether this claim has to wait for an editor. Nothing proves that a player is who they say, so only the plain case
   * goes through by itself: a member nobody else asks for, and an account that was never turned down and had no other
   * member before. That keeps one account from going through the seats and writing on each.
   */
  const needsEditor = (claim, member) => !store.getAutoApprove() || !member
    || withStatus('pending').some((c) => c.id !== claim.id && seatOf(c)?.id === member.id)
    || sql("SELECT * FROM claims WHERE username = ? AND status NOT IN ('pending', 'approved')").all(claim.username)
      .some((c) => ['rejected', 'revoked'].includes(c.status) || (c.verified_by && !byIdentity([member], c)));

  return {
    /* ---- Accounts and sessions ---- */
    signIn: ({ username, displayName, avatar, registeredAt }) => transaction(() => {
      const known = sql('SELECT registered_at FROM accounts WHERE username = ?').get(username);
      // Someone else registered a name that was given up: nothing of its former owner may pass on to them.
      if (known && known.registered_at !== registeredAt) sql('DELETE FROM accounts WHERE username = ?').run(username);
      sql(`INSERT INTO accounts VALUES (?, ?, ?, ?, ?) ON CONFLICT(username) DO UPDATE
        SET display_name = excluded.display_name, avatar = excluded.avatar, last_login_at = excluded.last_login_at`)
        .run(username, displayName, avatar, registeredAt, Date.now());
      sql('DELETE FROM account_sessions WHERE expires_at < ?').run(Date.now());
      const token = randomBytes(32).toString('base64url');
      sql('INSERT INTO account_sessions VALUES (?, ?, ?)').run(sha256(token), username, Date.now() + SESSION_MS);
      return { token, maxAge: SESSION_MS / 1000 };
    }),
    account: (token) => (token ? sql(`SELECT username, display_name, avatar FROM account_sessions JOIN accounts USING (username)
      WHERE token_hash = ? AND expires_at > ?`).get(sha256(token), Date.now()) : undefined),
    signOut: (token) => { if (token) sql('DELETE FROM account_sessions WHERE token_hash = ?').run(sha256(token)); },

    /* ---- The visitor's own claim ---- */
    /** The open claim, or the last one if an editor turned it down; null otherwise. */
    own(username) {
      const claim = openClaim(username) ?? sql('SELECT * FROM claims WHERE username = ? ORDER BY created_at DESC, rowid DESC').get(username);
      if (!claim || claim.status === 'withdrawn') return null;
      const open = ['pending', 'approved'].includes(claim.status);
      const member = open ? seatOf(claim) : null;
      const faction = member && sql('SELECT name, color, logo FROM factions WHERE id = ?').get(member.faction_id);
      return {
        status: claim.status, name: member?.name ?? claim.name, reason: claim.reason, createdAt: claim.created_at,
        member: member ? { id: member.id, name: member.name, uuid: member.uuid, title: member.title, bio: member.bio, faction: { ...faction } } : null,
      };
    },
    sentToday: (username) => sql('SELECT COUNT(*) AS n FROM claims WHERE username = ? AND created_at > ?').get(username, Date.now() - DAY_MS).n,
    check,
    /** Sends a claim. It takes effect at once if no editor is needed. */
    submit: (username, value, player) => transaction(() => {
      const { name, member } = check(username, value, player);
      sql("DELETE FROM claims WHERE status NOT IN ('pending', 'approved') AND decided_at < ?").run(Date.now() - KEEP_CLOSED_MS);
      sql("INSERT INTO claims (id, username, name, uuid, member_id, status, created_at) VALUES (?, ?, ?, ?, ?, 'pending', ?)")
        .run(randomUUID(), username, member?.name ?? player?.name ?? name, member ? member.uuid : player?.uuid ?? null, member?.id ?? null, Date.now());
      const claim = openClaim(username);
      if (!needsEditor(claim, member)) change(() => accept(claim, member, 'auto'));
    }),
    withdraw(username) {
      const claim = openClaim(username) ?? fail('没有可以取消的申请或认领');
      (claim.status === 'approved' ? change : transaction)(() => close(claim, 'withdrawn'));
    },
    setBio(username, bio) {
      const claim = openClaim(username);
      const member = claim?.status === 'approved' && seatOf(claim);
      if (!member) fail('认领生效并且在席时才能修改简介');
      store.updateMember(member.id, { bio: text(bio, '简介', 600) });
    },

    /* ---- The console ---- */
    forConsole() {
      const list = members();
      const held = holders(list);
      const show = (c) => {
        const member = c.status === 'approved' ? list.find((m) => held.get(m.id)?.id === c.id) : seatOf(c, list);
        return {
          id: c.id, username: c.username, displayName: c.display_name, avatar: c.avatar, name: c.name, uuid: c.uuid,
          verifiedBy: c.verified_by, at: c.decided_at ?? c.created_at,
          member: member ? { id: member.id, name: member.name, uuid: member.uuid, factionId: member.faction_id } : null,
        };
      };
      return { pending: withStatus('pending').map(show), approved: withStatus('approved').map(show) };
    },
    /** The name to look up before approving, when nobody in the house matches and the UUID is still unknown. */
    unidentified(id) {
      const claim = requireClaim(id, 'pending');
      return claim.uuid || seatOf(claim) ? null : claim.name;
    },
    identify: (id, player) => sql("UPDATE claims SET name = ?, uuid = ? WHERE id = ? AND status = 'pending' AND uuid IS NULL").run(player.name, player.uuid, id),
    /** `memberId` is the member the editor was shown, null for a new seat, so an approval never lands on anyone else. */
    approve: (id, { memberId = null, factionId }) => change(() => {
      const claim = requireClaim(id, 'pending');
      let member = seatOf(claim);
      if ((member?.id ?? null) !== memberId) fail('名单刚刚有变化，请核对后再批准');
      if (!member) {
        const [added] = store.addMembers(factionId, [{ name: claim.name, uuid: claim.uuid }]);
        member = members().find((m) => m.id === added);
      }
      const holder = holderOf(member);
      if (holder) fail(`“${member.name}”已由 ${holder.username} 认领，请先解除那一条`);
      accept(claim, member, 'admin');
    }),
    reject: (id, reason) => recorded(() => close(requireClaim(id, 'pending'), 'rejected', text(reason, '理由', 200))),
    revoke: (id, reason) => change(() => close(requireClaim(id, 'approved'), 'revoked', text(reason, '理由', 200))),

    /** The public state, with nothing but `claimed: true` on members somebody has claimed. */
    mark(state) {
      const held = holders();
      return { ...state, factions: state.factions.map((f) => ({ ...f, members: f.members.map((m) => (held.has(m.id) ? { ...m, claimed: true } : m)) })) };
    },
  };
}
