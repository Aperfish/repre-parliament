// What belongs to an editor besides a password: the blog account a helper signs in with, and the keys of their agents.
// Both hang on the helper, so taking the helper's password back ends them too. None of it is part of an export.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { fail, text } from './input.js';

const KEYS_EACH = 10;
const sha256 = (s) => createHash('sha256').update(s).digest('hex');

/** After openClaims, which makes the table of accounts. */
export function openEditors({ db, sql, transaction }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS helper_accounts (
      helper_id TEXT PRIMARY KEY REFERENCES helpers(id) ON DELETE CASCADE,
      username TEXT NOT NULL UNIQUE REFERENCES accounts(username) ON DELETE CASCADE, bound_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS agent_keys (
      id TEXT PRIMARY KEY, helper_id TEXT REFERENCES helpers(id) ON DELETE CASCADE, -- null: the owner's
      name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, write INTEGER NOT NULL, created_at INTEGER NOT NULL, last_at INTEGER
    );
  `);
  const helperName = (id) => sql('SELECT name FROM helpers WHERE id = ?').get(id)?.name ?? null;
  return {
    /** Whose session of the console this is: a helper's id, or null for the owner. */
    helperOf: (token) => sql('SELECT helper_id AS id FROM sessions WHERE token_hash = ?').get(sha256(token ?? ''))?.id ?? null,

    /* ---- Blog accounts ---- */
    /** { id, name } of the helper who signs in with this account, or null. */
    boundTo: (username) => { const row = sql('SELECT id, name FROM helper_accounts JOIN helpers ON id = helper_id WHERE username = ?').get(username ?? ''); return row ? { ...row } : null; },
    accountOf: (helperId) => { const row = sql('SELECT username, display_name AS displayName FROM helper_accounts JOIN accounts USING (username) WHERE helper_id = ?').get(helperId ?? ''); return row ? { ...row } : null; },
    bind: (helperId, username) => transaction(() => {
      const other = sql('SELECT helper_id AS id FROM helper_accounts WHERE username = ?').get(username)?.id;
      if (other && other !== helperId) fail(`这个博客账号已经绑定了协管“${helperName(other)}”，请找站长解除`);
      sql('INSERT INTO helper_accounts VALUES (?, ?, ?) ON CONFLICT(helper_id) DO UPDATE SET username = excluded.username, bound_at = excluded.bound_at').run(helperId, username, Date.now());
    }),
    /** Whoever came in with it is signed out as well, but for the session that asks for it. */
    unbind: (helperId, token = '') => transaction(() => {
      if (!sql('DELETE FROM helper_accounts WHERE helper_id = ?').run(helperId).changes) fail('没有绑定博客账号');
      sql('DELETE FROM sessions WHERE helper_id = ? AND token_hash <> ?').run(helperId, sha256(token));
    }),

    /* ---- Keys ---- */
    /** A helper sees their own, the owner everybody's. */
    listKeys: (helperId) => sql('SELECT k.id, k.name, k.write, k.created_at AS createdAt, k.last_at AS lastAt, k.helper_id AS helperId, h.name AS holder FROM agent_keys k LEFT JOIN helpers h ON h.id = k.helper_id ORDER BY k.created_at, k.rowid').all()
      .filter((k) => helperId === null || k.helperId === helperId).map(({ helperId: of, write, ...k }) => ({ ...k, write: Boolean(write), mine: of === helperId })),
    addKey: (helperId, { name, write }) => transaction(() => {
      if (sql('SELECT COUNT(*) AS n FROM agent_keys WHERE helper_id IS ?').get(helperId).n >= KEYS_EACH) fail(`每人最多 ${KEYS_EACH} 把密钥，请先收回不用的`);
      const secret = `tsl_${randomBytes(32).toString('base64url')}`;
      sql('INSERT INTO agent_keys (id, helper_id, name, hash, write, created_at) VALUES (?, ?, ?, ?, ?, ?)')
        .run(randomUUID(), helperId, text(name, '名称', 24, { required: true }), sha256(secret), Number(write === true), Date.now());
      return secret;
    }),
    removeKey: (helperId, id) => {
      const done = helperId === null ? sql('DELETE FROM agent_keys WHERE id = ?').run(id) : sql('DELETE FROM agent_keys WHERE id = ? AND helper_id = ?').run(id, helperId);
      if (!done.changes) fail('这把密钥已经收回了');
    },
    /** { id, by, write } for a key that is good, or null. */
    holderOf(secret) {
      const key = sql('SELECT k.id, k.name, k.write, k.last_at, h.name AS holder FROM agent_keys k LEFT JOIN helpers h ON h.id = k.helper_id WHERE k.hash = ?').get(sha256(secret ?? ''));
      if (!key) return null;
      if (Date.now() - (key.last_at ?? 0) > 60_000) sql('UPDATE agent_keys SET last_at = ? WHERE id = ?').run(Date.now(), key.id);
      return { id: key.id, by: `${key.holder ?? '站长'}（${key.name}）`, write: Boolean(key.write) };
    },
  };
}
