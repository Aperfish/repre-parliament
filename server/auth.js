import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const PARAMS = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const SESSION_MS = 14 * 24 * 60 * 60 * 1000;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 6;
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
  const check = (password) => {
    const hash = store.getPasswordHash();
    const run = queue.then(() => (hash ? verifyPassword(password, hash) : false));
    queue = run.catch(() => {});
    return run;
  };

  return {
    isConfigured: () => Boolean(store.getPasswordHash()),
    async login(ip, password) {
      if (blocked(ip)) return { error: 'blocked' };
      const entry = failures.get(ip) ?? { count: 0 };
      failures.set(ip, { count: entry.count + 1, until: Date.now() + WINDOW_MS });
      if (failures.size > 5000) failures.delete(failures.keys().next().value);
      if (!(await check(password))) return { error: 'wrong' };
      failures.delete(ip);
      const token = randomBytes(32).toString('base64url');
      store.addSession(sha256(token), Date.now() + SESSION_MS);
      return { token, maxAge: SESSION_MS / 1000 };
    },
    check,
    isValid: (token) => Boolean(token) && store.hasSession(sha256(token)),
    logout: (token) => token && store.removeSession(sha256(token)),
    async setPassword(password) {
      store.setPasswordHash(await hashPassword(password));
      store.clearSessions();
    },
  };
}
