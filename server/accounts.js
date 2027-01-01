// Visitors sign in with their blog (Halo) account and claim their own member.
//
// Halo is no OAuth provider, so one address of the blog, /repre-connect, is proxied here:
//   /auth/login          here    keeps a random nonce in a cookie, sends only its hash along as `state`
//   /repre-connect       blog    receives Halo's session cookie, asks Halo who that is, issues a one-time code
//   /auth/callback       here    needs the code and the nonce, starts a session of this site
// Halo's cookie is used for that one request and is never stored, logged or sent anywhere but to HALO_URL.
import { createHash, randomBytes } from 'node:crypto';
import { openClaims } from './claims.js';
import { openRequests } from './machines.js';
import { lookupPlayers } from './players.js';

const BRIDGE = '/repre-connect';
const WHOAMI = '/apis/uc.api.halo.run/v1alpha1/users/-';
const CODE_MS = 60_000;
/** Where a sign-in may start besides the front page, and where it goes back to. */
const FROMS = { machines: '/machines#account', console: '/console#blog' };
const LOGIN_S = 30 * 60; // long enough to register on the blog first
const MAX_CODES = 500;
const CLAIMS_PER_DAY = 5;
const BIOS_PER_HOUR = 20;

const secret = () => randomBytes(32).toString('base64url');
const digest = (s) => createHash('sha256').update(s).digest('base64url');
const isSecret = (s) => /^[\w-]{43}$/.test(s ?? '');
const readCookie = (req, name) => (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${name}=`))?.slice(name.length + 1);

/**
 * Shown on the blog's own address when Halo's session cookie is missing or stale. The browser asks Halo itself first:
 * "remember me" renews the session that way, so that long-lived cookie never has to come here.
 */
const connectScript = (publicUrl) => `
const query = new URLSearchParams(location.search);
const back = '${BRIDGE}?tried=1&state=' + encodeURIComponent(query.get('state'));
const login = '/login?redirect_uri=' + encodeURIComponent(back);
const signedIn = fetch('${WHOAMI}', { cache: 'no-store' }).then((r) => r.json()).then((d) => d.user.metadata.name !== 'anonymousUser').catch(() => false);
signedIn.then(async (yes) => {
  if (yes) return query.has('tried') ? ${JSON.stringify(`${publicUrl}/#login=unavailable`)} : back;
  if (!query.has('signup')) return login;
  await fetch(login).catch(() => {}); // Halo now knows where to go once the new account signs in
  return '/signup';
}).then((to) => location.replace(to));
`;

export function createAccounts({ store, fetch, secureCookie, http, publicUrl, haloUrl, blogUrls = [] }) {
  const { HttpError, send, sendJson, readJson } = http;
  const claims = openClaims(store);
  const requests = openRequests(store);
  const enabled = Boolean(publicUrl && haloUrl && blogUrls.length);
  const home = enabled && new URL(publicUrl).origin;
  const blogs = enabled ? blogUrls.map((u) => new URL(u)) : [];
  const codes = new Map(); // code -> { state, user, expires }
  const bios = new Map(); // username -> { count, until }

  // __Host- keeps other names under the same domain, such as the blog, from planting these cookies.
  const prefix = secureCookie ? '__Host-' : '';
  const LOGIN = `${prefix}repre_login`;
  const ACCOUNT = `${prefix}repre_account`;
  const FROM = `${prefix}repre_from`; // set while somebody signs in from the page of the machines, to go back there
  const cookie = (name, value, maxAge, sameSite) => `${name}=${value}; Path=/; HttpOnly; SameSite=${sameSite}; Max-Age=${maxAge}${secureCookie ? '; Secure' : ''}`;
  const redirect = (res, to, cookies = []) => send(res, 302, '', {
    Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...(cookies.length > 0 && { 'Set-Cookie': cookies }),
  });
  /** Back to the front page, which has a sentence for each of these words. */
  const giveUp = (res, why) => redirect(res, `${home}/#login=${why}`);

  /* ---- Signing in ---- */
  const login = (req, res, url) => {
    const blog = blogs.find((b) => b.host === url.searchParams.get('via')) ?? blogs[0];
    const kept = readCookie(req, LOGIN); // a second tab must not cut off the first
    const nonce = isSecret(kept) ? kept : secret();
    const signup = url.searchParams.get('to') === 'signup' ? '&signup=1' : '';
    const asked = url.searchParams.get('from');
    const from = Object.hasOwn(FROMS, asked ?? '') ? asked : '';
    return redirect(res, `${blog.origin}${BRIDGE}?state=${digest(nonce)}${signup}`, [cookie(LOGIN, nonce, LOGIN_S, 'Lax'), ...(from || readCookie(req, FROM) ? [cookie(FROM, from, from ? LOGIN_S : 0, 'Lax')] : [])]);
  };

  /** Only pictures the blog itself stores are shown; anything else falls back to an initial. */
  const avatarPath = (value) => {
    if (!value) return null;
    const url = URL.parse(value, blogs[0]);
    return url && blogs.some((b) => b.origin === url.origin) && url.pathname.startsWith('/upload/') ? url.pathname : null;
  };
  const askHalo = async (session) => {
    if (!/^[\w.-]{1,200}$/.test(session ?? '')) return null;
    const res = await fetch(new URL(WHOAMI, haloUrl), {
      headers: { Cookie: `SESSION=${session}`, Accept: 'application/json' }, redirect: 'manual', signal: AbortSignal.timeout(6000),
    });
    if (res.status >= 500) throw new Error(`Halo answered ${res.status}`);
    if (res.status !== 200) return null;
    const { user } = await res.json();
    const username = user.metadata.name;
    if (username === 'anonymousUser') return null;
    if (user.spec.disabled || user.metadata.deletionTimestamp || user.metadata.labels?.['halo.run/hidden-user'] === 'true') return { refused: true };
    return {
      username,
      displayName: [...String(user.spec.displayName || username).replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '')].slice(0, 40).join(''),
      avatar: avatarPath(user.spec.avatar),
      registeredAt: Math.floor(Date.parse(user.metadata.creationTimestamp) / 1000) || 0,
    };
  };

  const script = connectScript(home);
  const connectPage = `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="dark"><title>正在连接博客账号</title><p>正在连接博客账号…</p><noscript>请启用 JavaScript 后重试。</noscript><script data-cfasync="false">${script}</script></html>`;
  const connectPolicy = `default-src 'none'; script-src 'sha256-${createHash('sha256').update(script).digest('base64')}'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;

  const bridge = async (req, res, url) => {
    if (!blogs.some((b) => b.host === req.headers.host)) throw new HttpError(404, '页面不存在');
    const state = url.searchParams.get('state');
    if (!isSecret(state)) return giveUp(res, 'expired');
    let user;
    try { user = await askHalo(readCookie(req, 'SESSION')); } catch (error) {
      console.error(new Date().toISOString(), 'blog sign-in:', error.message);
      return giveUp(res, 'unavailable');
    }
    if (user?.refused) return giveUp(res, 'refused');
    if (!user) {
      return send(res, 200, connectPage, {
        // Cloudflare sits in front of the blog: a script it rewrote would no longer match the hash.
        'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': connectPolicy, 'X-Robots-Tag': 'noindex',
      });
    }
    for (const [code, entry] of codes) if (entry.expires < Date.now() || codes.size >= MAX_CODES) codes.delete(code);
    const code = secret();
    codes.set(code, { state, user, expires: Date.now() + CODE_MS });
    return redirect(res, `${home}/auth/callback?code=${code}&state=${state}`);
  };

  const callback = (req, res, url) => {
    const code = url.searchParams.get('code');
    const state = url.searchParams.get('state');
    const entry = codes.get(code);
    codes.delete(code); // one try, whatever comes of it
    const nonce = readCookie(req, LOGIN);
    if (!isSecret(nonce) || digest(nonce) !== state || entry?.state !== state || entry.expires < Date.now()) return giveUp(res, 'expired');
    claims.signOut(readCookie(req, ACCOUNT));
    const { token, maxAge } = claims.signIn(entry.user);
    const from = readCookie(req, FROM);
    return redirect(res, `${home}${Object.hasOwn(FROMS, from ?? '') ? FROMS[from] : '/#account'}`, [cookie(LOGIN, '', 0, 'Lax'), cookie(ACCOUNT, token, maxAge, 'Strict'), ...(from ? [cookie(FROM, '', 0, 'Lax')] : [])]);
  };

  /* ---- The visitor's own data ---- */
  const avatarUrl = (path) => (path && blogs.length ? `${blogs[0].origin}${path}?width=400` : null);
  const present = (account) => ({
    enabled, blogs: blogs.map((b) => b.host), signedIn: Boolean(account), ...(enabled && { auto: store.getAutoApprove() }),
    ...(account && {
      user: { username: account.username, displayName: account.display_name, avatar: avatarUrl(account.avatar) },
      claim: claims.own(account.username), machines: requests.own(account.username),
    }),
  });
  const limitClaims = (username) => {
    if (claims.sentToday(username) >= CLAIMS_PER_DAY) throw new HttpError(429, `一天最多提交 ${CLAIMS_PER_DAY} 次申请，请明天再试`);
  };
  const actions = {
    'POST claim': async (req, { username }) => {
      const { name } = await readJson(req, 4096);
      limitClaims(username);
      const { member } = claims.check(username, name);
      const player = member ? null : (await lookupPlayers([String(name).trim()], { fetch })).values().next().value;
      limitClaims(username); // others may have been sent meanwhile; from here on nothing waits
      claims.submit(username, name, player);
    },
    'DELETE claim': (req, { username }) => { claims.withdraw(username); },
    'POST machine': async (req, { username }) => { requests.submit(username, await readJson(req, 16 * 1024)); },
    'DELETE machine': async (req, { username }) => { requests.withdraw(username, (await readJson(req, 4096)).id); },
    'PUT bio': async (req, { username }) => {
      const { bio } = await readJson(req, 16 * 1024);
      const now = Date.now();
      const used = bios.get(username)?.until > now ? bios.get(username) : { count: 0, until: now + 60 * 60 * 1000 };
      if (used.count >= BIOS_PER_HOUR) throw new HttpError(429, '修改得太频繁了，请过一会儿再试');
      claims.setBio(username, bio);
      bios.set(username, { ...used, count: used.count + 1 });
    },
  };
  const accountApi = async (req, res, action) => {
    const token = readCookie(req, ACCOUNT);
    if (req.method === 'GET' && !action) return sendJson(res, 200, present(enabled ? claims.account(token) : null));
    if (!enabled) throw new HttpError(404, '没有这个接口');
    // The blog shares this site's domain, so SameSite does not keep its pages out. The origin has to match exactly.
    if (req.headers.origin !== home) throw new HttpError(403, '来源不受信任');
    if (req.method === 'POST' && action === 'logout') {
      claims.signOut(token);
      return sendJson(res, 200, present(null), { 'Set-Cookie': cookie(ACCOUNT, '', 0, 'Strict') });
    }
    const handler = actions[`${req.method} ${action}`];
    if (!handler) throw new HttpError(404, '没有这个接口');
    const account = claims.account(token);
    if (!account) throw new HttpError(401, '登录已失效，请重新登录');
    await store.as({ via: 'account', by: account.username }, () => handler(req, account));
    return sendJson(res, 200, present(account));
  };

  const pages = { '/auth/login': login, '/auth/callback': callback, [BRIDGE]: bridge };
  return {
    mark: claims.mark,
    claims,
    requests,
    enabled,
    /** The blog account this browser is signed in with: { username, displayName }, or null. */
    signedIn(req) { const a = enabled && claims.account(readCookie(req, ACCOUNT)); return a ? { username: a.username, displayName: a.display_name } : null; },
    /** Extra img-src for blog avatars. */
    imageSources: blogs.map((b) => b.origin).join(' '),
    /** The handler for this path, or undefined when it is none of ours. */
    route(path) {
      if (path === '/api/account' || path.startsWith('/api/account/')) return (req, res) => accountApi(req, res, path.slice('/api/account/'.length));
      const page = enabled && Object.hasOwn(pages, path) && pages[path];
      return page ? async (req, res, url) => {
        if (req.method !== 'GET') throw new HttpError(405, '不支持的请求方式');
        // Cloudflare tells browsers to fetch links ahead of the click; that must not start or finish a sign-in.
        if (/prefetch/.test(req.headers['sec-purpose'] ?? req.headers.purpose ?? '')) throw new HttpError(503, '不支持预读');
        return page(req, res, url);
      } : undefined;
    },

    /* ---- For signed-in editors ---- */
    forConsole() {
      const { pending, approved } = claims.forConsole();
      const withPicture = (c) => ({ ...c, avatar: avatarUrl(c.avatar) });
      return { enabled, auto: store.getAutoApprove(), pending: pending.map(withPicture), approved: approved.map(withPicture) };
    },
    machineRequests: () => requests.forConsole().map((r) => ({ ...r, avatar: avatarUrl(r.avatar) })),
    consoleRoutes: {
      'PATCH requests/:id': async (req, url, id) => {
        const { action, machine, reason } = await readJson(req);
        if (action === 'approve') requests.approve(id, machine ?? {});
        else if (action === 'reject') requests.reject(id, reason);
        else throw new HttpError(422, '未知的操作');
      },
      'PATCH claims': async (req) => {
        const { auto } = await readJson(req);
        if (typeof auto !== 'boolean') throw new HttpError(422, '未知的操作');
        store.setAutoApprove(auto);
      },
      'PATCH claims/:id': async (req, url, id) => {
        const { action, memberId, factionId, reason } = await readJson(req);
        if (action === 'reject') claims.reject(id, reason);
        else if (action === 'revoke') claims.revoke(id, reason);
        else if (action === 'approve') {
          const name = claims.unidentified(id);
          const player = name && (await lookupPlayers([name], { fetch })).values().next().value;
          if (player) claims.identify(id, player);
          claims.approve(id, { memberId, factionId });
        } else throw new HttpError(422, '未知的操作');
      },
    },
  };
}
