// Who may use the console: whoever has the main password, and the helpers it has made passwords for, one each.
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { fail, text } from './input.js';

const scryptAsync = promisify(scrypt);
const PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 6;
const MAX_HELPERS = 10; // each is tried when somebody signs in, and that takes a moment
export const MIN_PASSWORD = 10;

const sha256 = (s) => createHash('sha256').update(s).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(password.normalize('NFKC'), salt, 32, PARAMS);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  const [, salt, key] = stored.split('$');
  const expected = Buffer.from(key, 'base64');
  const actual = await scryptAsync(password.normalize('NFKC'), Buffer.from(salt, 'base64'), expected.length, PARAMS);
  return timingSafeEqual(actual, expected);
}

export function createAuth(store) {
  const failures = new Map(); // ip -> { count, until }
  let queue = Promise.resolve(); // hash one password at a time: each needs 32 MB

  const blocked = (ip) => {
    const f = failures.get(ip);
    if (f && f.until < Date.now()) failures.delete(ip);
    return (failures.get(ip)?.count ?? 0) >= MAX_FAILURES;
  };
  /** Whose password this is: { helper: null } for the main one, { helper } for a helper's, or null. */
  const match = (password) => {
    const run = queue.then(async () => {
      const main = store.getPasswordHash();
      if (!main) return null;
      if (await verifyPassword(password, main)) return { helper: null };
      for (const helper of store.listHelpers()) if (await verifyPassword(password, helper.hash)) return { helper };
      return null;
    });
    queue = run.catch(() => {});
    return run;
  };
  const attempt = async (ip, password) => {
    if (blocked(ip)) return { error: 'blocked' };
    const entry = failures.get(ip) ?? { count: 0 };
    failures.set(ip, { count: entry.count + 1, until: Date.now() + WINDOW_MS });
    if (failures.size > 5000) failures.delete(failures.keys().next().value);
    const found = await match(password);
    if (!found) return { error: 'wrong' };
    failures.delete(ip);
    return found;
  };

  return {
    isConfigured: () => Boolean(store.getPasswordHash()),
    async login(ip, password) {
      const found = await attempt(ip, password);
      if (found.error) return found;
      const token = randomBytes(32).toString('base64url');
      // Taken back while the password was being checked: then there is nobody to sign in.
      if (!store.addSession(sha256(token), Date.now() + SESSION_MS, found.helper?.id ?? null)) return { error: 'wrong' };
      return { token, maxAge: SESSION_MS / 1000, helper: found.helper };
    },
    /** A session for an editor who showed in another way who they are; null is the owner. */
    admit(helperId) {
      const token = randomBytes(32).toString('base64url');
      return store.addSession(sha256(token), Date.now() + SESSION_MS, helperId) ? { token, maxAge: SESSION_MS / 1000 } : null;
    },
    /** Who is signed in: { owner, name }, or null. */
    who: (token) => (token ? store.sessionOf(sha256(token)) : null),
    logout: (token) => token && store.removeSession(sha256(token)),
    /** Changes the main password for somebody who knows it. */
    async changePassword(ip, current, next) {
      const found = await attempt(ip, current);
      if (found.error || found.helper) return { error: found.error ?? 'wrong' };
      await this.setPassword(next);
      return {};
    },
    async setPassword(password) {
      store.setPasswordHash(await hashPassword(password));
      store.clearSessions();
    },
    async addHelper(name, password) {
      const helper = { id: randomUUID(), name: text(name, '给谁用', 24, { required: true }) };
      if ([...password].length < MIN_PASSWORD) fail(`密码至少需要 ${MIN_PASSWORD} 位`);
      const same = () => store.listHelpers().some((h) => h.name.toLowerCase() === helper.name.toLowerCase());
      if (store.listHelpers().length >= MAX_HELPERS) fail(`最多 ${MAX_HELPERS} 个协管密码，请先收回不用的`);
      if (same()) fail(`已经给“${helper.name}”建过密码了`);
      if (await match(password)) fail('这个密码已经在用了，请换一个');
      const hash = await hashPassword(password);
      if (same()) fail(`已经给“${helper.name}”建过密码了`); // meanwhile, from another window
      store.addHelper({ ...helper, hash });
      return helper;
    },
    /** They are signed out at once. */
    removeHelper: (id) => { if (!store.removeHelper(id)) fail('这个密码已经收回了'); },
    listHelpers: () => store.listHelpers().map(({ hash, ...helper }) => helper),
  };
}
