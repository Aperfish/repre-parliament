// A stand-in for the blog in tests and local work: the few Halo pages that signing in touches, plus the nginx rule
// that hands /repre-connect to this site. Any username signs in; there are no passwords.
//   node dev/fake-blog.js 8104 http://localhost:8103
import { randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';

const ANONYMOUS = { metadata: { name: 'anonymousUser', labels: { 'halo.run/hidden-user': 'true' }, creationTimestamp: '2026-01-01T00:00:00Z' }, spec: { disabled: true, displayName: 'Anonymous User' } };
const AVATAR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><path fill="#e87d98" d="M0 0h8v8H0z"/><path fill="#fff" d="M2 2h1v2H2zM5 2h1v2H5zM2 5h4v1H2z"/></svg>';

const RSS = `<rss><channel>${[['Fri, 4 Dec 2026 20:33:02 GMT', '星趴技能动画生成器', '选择透明 PNG 立绘，套用圆角胖星、波点、金星和剪影入场。'], ['Wed, 11 Nov 2026 02:00:00 GMT', '计分板工作台', '按赛程样式制作比赛图片。']]
  .map(([date, title, text], i) => `<item><title><![CDATA[${title}]]></title><link>http://localhost:8106/archives/${i}</link><description><![CDATA[${text}]]></description><pubDate>${date}</pubDate></item>`).join('')}</channel></rss>`;

export function createFakeBlog({ site }) {
  const sessions = new Map(); // id -> { user?, redirect? }
  const seen = []; // what Halo itself received
  const users = new Map();
  const addUser = (name, spec = {}, metadata = {}) => {
    users.set(name, { metadata: { name, creationTimestamp: '2026-02-03T04:05:06.123Z', ...metadata }, spec: { displayName: name, email: `${name}@private.example`, phone: '13800000000', ...spec } });
    return users.get(name);
  };
  const signIn = (name) => { const id = randomUUID(); sessions.set(id, { user: name }); return id; };
  const blog = { site, users, seen, addUser, signIn, broken: false };

  blog.server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://blog');
    const cookies = Object.fromEntries((req.headers.cookie ?? '').split(/;\s*/).map((c) => c.split('=')));
    const reply = (status, headers, body = '') => { res.writeHead(status, headers); res.end(body); };

    if (url.pathname === '/repre-connect') {
      const to = new URL(blog.site);
      req.pipe(request({ host: to.hostname, port: to.port, path: req.url, method: req.method, headers: { host: req.headers.host, cookie: `SESSION=${cookies.SESSION ?? ''}` } },
        (up) => { res.writeHead(up.statusCode, up.headers); up.pipe(res); }).on('error', () => reply(502, {})));
      return;
    }
    seen.push({ path: url.pathname, headers: req.headers });
    if (url.pathname === '/apis/uc.api.halo.run/v1alpha1/users/-') {
      if (blog.broken) return reply(502, {}, 'bad gateway');
      const headers = { 'Content-Type': 'application/json' };
      // "Remember me", as in Halo: a stale session is quietly replaced, but only for the browser itself.
      if (!sessions.get(cookies.SESSION)?.user && users.has(cookies['remember-me'])) {
        cookies.SESSION = signIn(cookies['remember-me']);
        headers['Set-Cookie'] = `SESSION=${cookies.SESSION}; Path=/; HttpOnly; SameSite=Lax`;
      }
      return reply(200, headers, JSON.stringify({ user: users.get(sessions.get(cookies.SESSION)?.user) ?? ANONYMOUS, roles: [] }));
    }
    if (url.pathname === '/rss.xml') return reply(200, { 'Content-Type': 'application/xml' }, RSS);
    if (url.pathname.startsWith('/upload/')) return reply(200, { 'Content-Type': 'image/svg+xml' }, AVATAR);
    if (url.pathname === '/login' || url.pathname === '/signup') {
      const id = sessions.has(cookies.SESSION) ? cookies.SESSION : randomUUID();
      const session = sessions.get(id) ?? {};
      sessions.set(id, session);
      if (url.searchParams.has('redirect_uri')) session.redirect = url.searchParams.get('redirect_uri');
      const headers = { 'Set-Cookie': `SESSION=${id}; Path=/; HttpOnly; SameSite=Lax`, 'Content-Type': 'text/html; charset=utf-8' };
      if (req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const name = new URLSearchParams(body).get('username');
        if (url.pathname === '/signup') { addUser(name); return reply(302, { ...headers, Location: '/login?signup' }); }
        if (!users.has(name)) addUser(name, { displayName: `${name} 同学`, avatar: '/upload/avatar.svg' });
        session.user = name;
        return reply(302, { ...headers, Location: session.redirect ?? '/uc' });
      }
      return reply(200, headers, `<!doctype html><meta charset="utf-8"><title>假博客</title><h1>假博客${url.pathname}</h1><form method="post"><input name="username" value="alice" autofocus><button>${url.pathname}</button></form><a href="/signup">注册</a>`);
    }
    if (url.pathname === '/logout') { sessions.delete(cookies.SESSION); return reply(200, {}, 'signed out'); }
    return reply(404, {}, 'not found');
  });
  return blog;
}

if (import.meta.main) {
  const blog = createFakeBlog({ site: process.argv[3] ?? 'http://localhost:8103' });
  blog.addUser('banned', { disabled: true });
  blog.server.listen(Number(process.argv[2] ?? 8104), '127.0.0.1', () => console.log(`fake blog on http://localhost:${blog.server.address().port}`));
}
