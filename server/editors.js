// What belongs to an editor besides a password: the blog account they sign in with, and the keys of their agents.
// A helper's end with the helper's password, the owner's when the main password changes (see store.setPasswordHash).
// None of it is part of an export. Everywhere here the owner is the helper whose id is null.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { fail, text } from './input.js';

const KEYS_EACH = 10;
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export function openEditors({ db, sql, transaction }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS helper_accounts (
      helper_id TEXT PRIMARY KEY REFERENCES helpers(id) ON DELETE CASCADE,
      username TEXT NOT NULL UNIQUE REFERENCES accounts(username) ON DELETE CASCADE, bound_at INTEGER NOT NULL
    );
  `);
  for (const [table, column] of [['helpers', 'can_publish'], ['agent_keys', 'publish']]) {
    if (!sql(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`);
  }
  return {
    /** Whose session of the console this is: a helper's id, or null for the owner. */
    helperOf: (token) => sql('SELECT helper_id AS id FROM sessions WHERE token_hash = ?').get(sha256(token ?? ''))?.id ?? null,

    /* ---- Blog accounts ---- */
    /** { id, name } of the helper who signs in with this account, or null. */
    boundTo: (username) => {
      if (sql('SELECT 1 FROM owner_account WHERE username = ?').get(username ?? '')) return { id: null, name: '站长' };
      const row = sql('SELECT id, name FROM helper_accounts JOIN helpers ON id = helper_id WHERE username = ?').get(username ?? '');
      return row ? { ...row } : null;
    },
    accountOf: (helperId) => {
      const row = helperId === null ? sql('SELECT username, display_name AS displayName FROM owner_account JOIN accounts USING (username)').get()
        : sql('SELECT username, display_name AS displayName FROM helper_accounts JOIN accounts USING (username) WHERE helper_id = ?').get(helperId);
      return row ? { ...row } : null;
    },
    bind(helperId, username) {
      const other = this.boundTo(username);
      if (other && other.id !== helperId) fail(other.id === null ? '这个博客账号已经绑定了站长' : `这个博客账号已经绑定了协管“${other.name}”，请先由站长解除`);
      if (helperId === null) sql('INSERT INTO owner_account VALUES (1, ?, ?) ON CONFLICT(one) DO UPDATE SET username = excluded.username, bound_at = excluded.bound_at').run(username, Date.now());
      else sql('INSERT INTO helper_accounts VALUES (?, ?, ?) ON CONFLICT(helper_id) DO UPDATE SET username = excluded.username, bound_at = excluded.bound_at').run(helperId, username, Date.now());
    },
    /** Whoever came in with it is signed out as well, but for the session that asks for it. */
    unbind: (helperId, token = '') => transaction(() => {
      const gone = helperId === null ? sql('DELETE FROM owner_account').run() : sql('DELETE FROM helper_accounts WHERE helper_id = ?').run(helperId);
      if (!gone.changes) fail('没有绑定博客账号');
      sql('DELETE FROM sessions WHERE helper_id IS ? AND token_hash <> ?').run(helperId, sha256(token));
    }),

    /* ---- Keys ---- */
    /** Whether this editor's agents may put pages online. The owner decides it for each helper, and may think again. */
    mayPublish: (helperId) => helperId === null || Boolean(sql('SELECT can_publish FROM helpers WHERE id = ?').get(helperId)?.can_publish),
    letPublish: (helperId, on) => { if (!sql('UPDATE helpers SET can_publish = ? WHERE id = ?').run(Number(on), helperId).changes) fail('没有这个协管'); },
    /** A helper sees their own, the owner everybody's. */
    listKeys: (helperId) => sql('SELECT k.id, k.name, k.write, k.publish, h.can_publish AS allowed, k.created_at AS createdAt, k.last_at AS lastAt, k.helper_id AS helperId, h.name AS holder FROM agent_keys k LEFT JOIN helpers h ON h.id = k.helper_id ORDER BY k.created_at, k.rowid').all()
      .filter((k) => helperId === null || k.helperId === helperId).map(({ helperId: of, write, publish, allowed, ...k }) => ({ ...k, write: Boolean(write), publish: Boolean(publish && (of === null || allowed)), mine: of === helperId })),
    addKey(helperId, { name, write, publish }) { return transaction(() => {
      if (publish === true && !this.mayPublish(helperId)) fail('站长还没有允许你发布页面');
      if (sql('SELECT COUNT(*) AS n FROM agent_keys WHERE helper_id IS ?').get(helperId).n >= KEYS_EACH) fail(`每人最多 ${KEYS_EACH} 把密钥，请先收回不用的`);
      const secret = `tsl_${randomBytes(32).toString('base64url')}`;
      sql('INSERT INTO agent_keys (id, helper_id, name, hash, write, publish, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), helperId, text(name, '名称', 24, { required: true }), sha256(secret), Number(write === true || publish === true), Number(publish === true), Date.now());
      return secret;
    }); },
    removeKey: (helperId, id) => {
      const done = helperId === null ? sql('DELETE FROM agent_keys WHERE id = ?').run(id) : sql('DELETE FROM agent_keys WHERE id = ? AND helper_id = ?').run(id, helperId);
      if (!done.changes) fail('这把密钥已经收回了');
    },
    /** { id, by, write, publish } for a key that is good, or null. */
    holderOf(secret) {
      const key = sql('SELECT k.id, k.name, k.write, k.publish, k.helper_id, k.last_at, h.can_publish, h.name AS holder FROM agent_keys k LEFT JOIN helpers h ON h.id = k.helper_id WHERE k.hash = ?').get(sha256(secret ?? ''));
      if (!key) return null;
      if (Date.now() - (key.last_at ?? 0) > 60_000) sql('UPDATE agent_keys SET last_at = ? WHERE id = ?').run(Date.now(), key.id);
      return { id: key.id, by: `${key.holder ?? '站长'}（${key.name}）`, write: Boolean(key.write), publish: Boolean(key.publish && (key.helper_id === null || key.can_publish)) };
    },
  };
}
