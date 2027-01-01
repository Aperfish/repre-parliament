import { createHash, randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAccounts } from './accounts.js';
import { createAgent } from './agent.js';
import { createAuth, MIN_PASSWORD } from './auth.js';
import { openEditors } from './editors.js';
import { registerFeatures } from './features.js';
import { createFeed } from './feed.js';
import { createMcp } from './mcp.js';
import { FRAME_CSP, openPages } from './pages.js';
import { createNameTracker } from './names.js';
import { createAvatars, lookupPlayers } from './players.js';
import { InputError, fail } from './input.js';
import { openStore } from './store.js';

const PUBLIC = fileURLToPath(new URL('../public/', import.meta.url));
const COOKIE = 'repre_session';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8',
};
const LOGO_KINDS = [
  ['.png', (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))],
  ['.webp', (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
  ['.svg', (b) => /^\uFEFF?\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(b.toString('utf8', 0, 4096))],
];

const csp = (frameAncestors) => [
  "default-src 'self'", "img-src 'self' data: blob:", "object-src 'none'", "base-uri 'none'", "form-action 'self'", `frame-ancestors ${frameAncestors}`,
].join('; ');
const MAP = 'https://map.zenoxs.cn'; // the server's own 3D map, shown inside the page of the machines
// Cloudflare inserts its visitor-statistics script into pages it proxies. Allowed on the public page only.
// Pictures in the members' posts come straight from the official site.
const PAGE_CSP = `${csp("'self' https://asatorina.top https://*.asatorina.top").replace("data: blob:", "data: blob: https://zenoxs.cn")}; script-src 'self' 'inline-speculation-rules' https://static.cloudflareinsights.com; connect-src 'self' https://cloudflareinsights.com`;
const CONSOLE_CSP = csp("'none'");

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function createApp({ dataDir, secureCookie = true, production = true, fetch = globalThis.fetch, nameOptions, accounts: accountConfig = {} }) {
  const store = openStore(dataDir);
  const auth = createAuth(store);
  const avatar = createAvatars(join(dataDir, 'avatars'), { fetch });
  const names = createNameTracker(store, { fetch, ...nameOptions });
  const feed = createFeed({ store, fetch });
  const logoDir = join(dataDir, 'logos');

  // Static files are listed once, so a request can only ever name a file that is really in public/.
  const files = new Map();
  for (const entry of readdirSync(PUBLIC, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(`/${path.slice(PUBLIC.length).split(sep).join('/')}`, path);
  }
  // Cloudflare lets browsers keep scripts and styles for hours whatever we say, so a new page could meet old ones.
  // Pages therefore name them under /v/<hash of public/>/; relative imports and url()s stay under it by themselves.
  const digest = createHash('sha1');
  for (const [path, file] of [...files].sort(([a], [b]) => (a < b ? -1 : 1))) if (!path.endsWith('.woff2')) digest.update(path).update(readFileSync(file));
  const version = `/v/${digest.digest('hex').slice(0, 12)}`;
  const versioned = (html) => html.replace(/(href|src)="(\/[\w/-]+\.(?:css|js|svg))"/g, (all, name, path) => (files.has(path) ? `${name}="${version}${path}"` : all));
  const cache = new Map();
  const load = (path) => {
    if (production && cache.has(path)) return cache.get(path);
    const body = readFileSync(path);
    const file = { body, etag: `"${createHash('sha1').update(body).digest('base64url')}"` };
    cache.set(path, file);
    return file;
  };

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Length': Buffer.byteLength(body), 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin', ...headers });
    res.end(res.req.method === 'HEAD' ? undefined : body);
  };
  // nginx marks the tag weak (W/) when it compresses the reply.
  const unchanged = (req, etag) => req.headers['if-none-match']?.replace(/^W\//, '') === etag;
  const sendJson = (res, status, data, headers = {}) => send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });

  const sendFile = (req, res, path, headers = {}) => {
    const { body, etag } = load(path);
    const type = TYPES[extname(path)] ?? 'application/octet-stream';
    const lasting = path.includes(`${sep}fonts${sep}`) && path.endsWith('.woff2');
    // Open to all, so that the editors' pages, which have no origin, can use the site's own modules and fonts.
    const common = { ETag: etag, 'Access-Control-Allow-Origin': '*', 'Cache-Control': lasting ? 'public, max-age=31536000, immutable' : 'no-cache', ...headers };
    if (unchanged(req, etag)) { res.writeHead(304, common); res.end(); return; }
    send(res, 200, body, { 'Content-Type': type, ...common });
  };

  const readBody = async (req, limit) => {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) throw new HttpError(413, `内容过大，最多 ${Math.round(limit / 1024)} KB`);
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  };
  const readJson = async (req, limit = 64 * 1024) => {
    if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) throw new HttpError(415, '请求格式不正确');
    let data;
    try { data = JSON.parse((await readBody(req, limit)).toString('utf8')); } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, '请求内容不是有效的 JSON');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new HttpError(400, '请求格式不正确');
    return data;
  };

  const token = (req) => (req.headers.cookie ?? '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  const cookie = (value, maxAge) => `${COOKIE}=${value}; Path=/api/console; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secureCookie ? '; Secure' : ''}`;
  // The app only listens behind the reverse proxy, which overwrites X-Real-IP.
  const clientIp = (req) => String(req.headers['x-real-ip'] ?? req.socket.remoteAddress);

  const accounts = createAccounts({ store, fetch, secureCookie, http: { HttpError, send, sendJson, readJson }, ...accountConfig });
  const houseState = () => accounts.mark(store.state());
  const withAvatars = (policy) => policy.replace("img-src 'self'", `img-src 'self' ${accounts.imageSources}`);

  /** A page with its data embedded, so it draws without a second request. */
  const sendPage = (req, res, name, { title, description, state, policy = PAGE_CSP, status = 200 }) => {
    const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
    const html = versioned(load(files.get(name)).body.toString('utf8'))
      .replaceAll('%TITLE%', () => esc(title)).replaceAll('%DESCRIPTION%', () => esc(description))
      .replace('%STATE%', () => JSON.stringify(state).replace(/</g, '\\u003c'));
    const etag = `"${createHash('sha1').update(html).digest('base64url')}"`;
    const headers = { ETag: etag, 'Cache-Control': 'no-cache', 'Content-Security-Policy': withAvatars(policy) };
    if (unchanged(req, etag)) { res.writeHead(304, headers); res.end(); return; }
    send(res, status, html, { 'Content-Type': TYPES['.html'], ...headers });
  };

  const sendHouse = async (req, res) => {
    const state = houseState();
    const { title, subtitle } = state.settings;
    const seats = state.factions.reduce((n, f) => n + f.members.length, 0);
    const { machines, ...list } = store.listMachines();
    const { places } = await feed.read(['places'], 0); // never waits
    // The rest is told on their own page.
    const works = { ...list, machines: machines.map(({ guide, builder, ...machine }) => machine), places: (places ?? []).filter((p) => p.kind === 'landmark') };
    return sendPage(req, res, '/index.html', { state: { ...state, works, pages: pages.listed() }, title: [title, subtitle].filter(Boolean).join(' - '), description: `${subtitle || title}，共 ${seats} 席。点击席位查看成员的官网档案。` });
  };
  const sendMachines = async (req, res) => {
    const { settings: { title, subtitle, homeUrl, town }, factions } = store.state();
    const list = store.listMachines();
    // Zones carry the emblem of a faction.
    const emblems = factions.filter((f) => list.zones.some((z) => z.factionId === f.id)).map(({ id, name, color, logo }) => ({ id, name, color, logo }));
    // The outlines are a backdrop: the page never waits for them.
    const { places } = await feed.read(['places'], 0);
    return sendPage(req, res, '/machines.html', {
      state: { settings: { homeUrl, town }, ...list, factions: emblems, places: places ?? [] }, policy: `${PAGE_CSP}; frame-src ${MAP}`,
      title: ['机器点位', subtitle || title].join(' - '), description: `${list.machines.length} 台机器在哪、产什么、怎么去。复制指令就能传送过去。`,
    });
  };

  /** An editor's page: ours around it at /p/<id>, itself in a frame at /p/<id>/frame. See pages.js. */
  const sendEditorPage = (req, res, url, id, framed) => {
    const token = url.searchParams.get('draft') ?? '';
    const page = pages.view(id, token);
    if (framed) {
      // Opened by itself it would be just as shut in, but nothing would say whose it is.
      if (req.headers['sec-fetch-dest'] === 'document') { res.writeHead(302, { Location: `/p/${id}${token && `?draft=${encodeURIComponent(token)}`}`, 'Cache-Control': 'no-store' }); res.end(); return; }
      if (!page) throw new HttpError(404, '页面不存在');
      send(res, 200, versioned(pages.document(page)), { 'Content-Type': TYPES['.html'], 'Cache-Control': 'private, no-store', 'Content-Security-Policy': FRAME_CSP, 'X-Robots-Tag': 'noindex' });
      return;
    }
    if (page?.draft) res.setHeader('X-Robots-Tag', 'noindex');
    sendPage(req, res, '/page.html', {
      status: page ? 200 : 404, title: page ? `${page.draft ? '预览：' : ''}${page.name} - 众议院` : '没有这个页面 - 众议院', description: page?.description ?? '',
      state: page ? { name: page.name, draft: page.draft, frame: `/p/${id}/frame${token && `?draft=${encodeURIComponent(token)}`}` } : null,
    });
  };

  const saveLogo = (id, body) => {
    const ext = LOGO_KINDS.find(([, test]) => test(body))?.[0];
    if (!ext) throw new InputError('徽标需要是 PNG、WebP 或 SVG 图片');
    const name = `${randomUUID()}${ext}`;
    writeFileSync(join(logoDir, name), body);
    try { store.setLogo(id, name); } catch (error) { rmSync(join(logoDir, name)); throw error; }
  };

  const withUuids = async (names) => {
    const found = await lookupPlayers(names, { fetch });
    return names.map((name) => found.get(name.toLowerCase()) ?? { name, uuid: null });
  };

  const features = registerFeatures({ store, feed });
  const pages = openPages(store);
  const agent = createAgent({ features, pages, site: accountConfig.publicUrl && new URL(accountConfig.publicUrl).origin, store, claims: accounts.claims, requests: accounts.requests, saveLogo, fetch });
  const editors = openEditors(store);
  const mcp = createMcp({ agent, editors, http: { HttpError, send, sendJson, readBody } });

  // Every handler below runs only for a signed-in editor and answers with the whole new state.
  const consoleRoutes = {
    'GET state': () => null,
    'GET lookup': async (req, url) => ({ player: (await lookupPlayers([url.searchParams.get('name') ?? ''], { fetch })).values().next().value ?? null }),
    'POST members': async (req) => {
      const { factionId, names } = await readJson(req);
      const people = await withUuids(store.checkNewNames(factionId, names));
      store.addMembers(factionId, people);
      return { added: people.map((p) => p.name), withoutIcon: people.filter((p) => !p.uuid).map((p) => p.name) };
    },
    'POST members/restore': async (req) => { store.restoreMember(await readJson(req)); },
    'POST members/move': async (req) => { const { ids, factionId } = await readJson(req); return store.moveMembers(ids, factionId); },
    'POST members/arrange': async (req) => { store.arrangeMembers((await readJson(req)).groups); },
    'PATCH members/:id': async (req, url, id) => { store.updateMember(id, await readJson(req)); },
    'DELETE members/:id': (req, url, id) => ({ removed: store.removeMember(id) }),
    'PATCH factions/:id': async (req, url, id) => { store.updateFaction(id, await readJson(req)); },
    'DELETE factions/:id': (req, url, id) => { store.removeFaction(id); },
    'PUT logos/:id': async (req, url, id) => { saveLogo(id, await readBody(req, 512 * 1024)); },
    'DELETE logos/:id': (req, url, id) => { store.setLogo(id, null); },
    'PATCH settings': async (req) => { store.updateSettings(await readJson(req)); },
    'POST notices': async (req) => ({ id: store.addNotice(await readJson(req)) }),
    'PATCH notices/:id': async (req, url, id) => { store.updateNotice(id, await readJson(req)); },
    'DELETE notices/:id': (req, url, id) => ({ removed: store.removeNotice(id) }),
    'POST phomes': async (req) => ({ id: store.addPhome(await readJson(req)) }),
    'PATCH phomes/:id': async (req, url, id) => { store.updatePhome(id, await readJson(req)); },
    'DELETE phomes/:id': (req, url, id) => ({ removed: store.removePhome(id) }),
    'POST zones': async (req) => ({ id: store.addZone(await readJson(req)) }),
    'PATCH zones/:id': async (req, url, id) => { store.updateZone(id, await readJson(req)); },
    'DELETE zones/:id': (req, url, id) => ({ removed: store.removeZone(id) }),
    'POST machines': async (req) => ({ id: store.addMachine(await readJson(req)) }),
    'PATCH machines/:id': async (req, url, id) => { store.updateMachine(id, await readJson(req)); },
    'DELETE machines/:id': (req, url, id) => ({ removed: store.removeMachine(id) }),
    'PATCH pages/:id': async (req, url, id, me) => {
      const { online } = await readJson(req);
      if (typeof online !== 'boolean') throw new HttpError(422, '未知的操作');
      const work = () => pages.setOnline(id, online, me.owner);
      if (me.owner) store.forOwner(work); else work();
    },
    'DELETE pages/:id': (req, url, id, me) => { pages.remove(id, me.owner); },
    'POST changes/undo': async (req, url, id, me) => {
      const { id: change } = await readJson(req);
      store.undoChange(change, (c) => { if (c.owner_only && !me.owner) fail('这条是整份导入，只有站长能撤销'); });
    },
    'PUT import': async (req) => { store.importAll(await readJson(req, 2 * 1024 * 1024)); },
    ...accounts.consoleRoutes,
  };

  // These answer without the state, so the page can ask for progress without redrawing the board.
  const nameRoutes = {
    'GET changes': (url) => (url.searchParams.has('id') ? { change: store.getChange(url.searchParams.get('id')) } : store.listChanges({ before: url.searchParams.get('before') })),
    'GET names': () => names.status(),
    'POST names/check': () => { const now = Date.now(); names.check(); return { now, ...names.status() }; },
    'GET names/profile': (url) => names.profile(url.searchParams.get('uuid')),
  };

  for (const [path, apply] of features.consolePost) {
    const route = `POST ${path}`;
    if (Object.hasOwn(consoleRoutes, route) || Object.hasOwn(nameRoutes, route)) throw new Error(`Duplicate console route: ${route}`);
    consoleRoutes[route] = async (req) => apply(await readJson(req));
  }
  const publicQueries = new Map([
    ['parliament', { read: () => ({ ...houseState(), updatedAt: store.updatedAt() }), headers: { 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' } }],
    ['machines', { read: () => store.listMachines(), headers: { 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' } }],
  ]);
  for (const [path, query] of features.publicGet) {
    if (publicQueries.has(path)) throw new Error(`Duplicate public route: ${path}`);
    publicQueries.set(path, query);
  }

  const consoleApi = async (req, res, url, path) => {
    if (!['GET', 'HEAD'].includes(req.method)) {
      const origin = req.headers.origin;
      if (origin && URL.parse(origin)?.host !== req.headers.host) throw new HttpError(403, '来源不受信任');
    }
    if (req.method === 'GET' && path === 'session') {
      const account = accounts.signedIn(req);
      return sendJson(res, 200, {
        configured: auth.isConfigured(), signedIn: Boolean(auth.who(token(req))),
        // Editors may come in with their blog account once it is bound to them.
        ...(accounts.enabled && { blog: { account, boundTo: account && (editors.boundTo(account.username)?.name ?? null) } }),
      });
    }
    if (req.method === 'POST' && path === 'login') {
      const { password, bind } = await readJson(req, 4096);
      if (bind && accounts.signedIn(req)?.username !== bind) throw new HttpError(409, '博客账号的登录有变化，请刷新页面');
      if (!auth.isConfigured()) throw new HttpError(409, '还没有设置管理密码');
      const result = await auth.login(clientIp(req), String(password ?? '').slice(0, 200));
      if (result.error === 'blocked') throw new HttpError(429, '尝试次数过多，请 10 分钟后再试');
      if (result.error) throw new HttpError(401, '密码不正确');
      if (bind) try { editors.bind(result.helper?.id ?? null, bind); } catch (error) { auth.logout(result.token); throw error; }
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie(result.token, result.maxAge) });
    }
    if (req.method === 'POST' && path === 'login/account') {
      const editor = editors.boundTo(accounts.signedIn(req)?.username);
      const result = editor && auth.admit(editor.id);
      if (!result) throw new HttpError(403, '这个博客账号还没有绑定');
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie(result.token, result.maxAge) });
    }
    const me = auth.who(token(req));
    if (!me) throw new HttpError(401, '登录已失效，请重新登录');
    if (req.method === 'POST' && path === 'logout') {
      auth.logout(token(req));
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    }
    // Passwords, and replacing everything there is, are not for helpers.
    if (!me.owner && (/^(password|import|helpers|agent)(\/|$)/.test(path))) throw new HttpError(403, '协管密码不能做这个操作，请找站长');
    if (req.method === 'POST' && path === 'password') {
      const { current, next } = await readJson(req, 4096);
      if ([...String(next ?? '')].length < MIN_PASSWORD) throw new InputError(`新密码至少需要 ${MIN_PASSWORD} 位`);
      const result = await auth.changePassword(clientIp(req), String(current ?? '').slice(0, 200), String(next).slice(0, 200));
      if (result.error === 'blocked') throw new HttpError(429, '尝试次数过多，请 10 分钟后再试');
      if (result.error) throw new InputError('当前密码不正确');
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
    }

    if (path === 'helpers' || path.startsWith('helpers/')) {
      if (req.method === 'POST' && path === 'helpers') { const { name, password } = await readJson(req, 4096); await auth.addHelper(name, String(password ?? '').slice(0, 200)); }
      else if (req.method === 'PATCH' && path !== 'helpers') editors.letPublish(path.slice('helpers/'.length), (await readJson(req, 4096)).publish === true);
      else if (req.method === 'DELETE' && path.endsWith('/account')) editors.unbind(path.slice('helpers/'.length, -'/account'.length));
      else if (req.method === 'DELETE' && path !== 'helpers') auth.removeHelper(path.slice('helpers/'.length));
      else if (req.method !== 'GET' || path !== 'helpers') throw new HttpError(404, '没有这个接口');
      return sendJson(res, 200, { helpers: auth.listHelpers().map((h) => ({ ...h, account: editors.accountOf(h.id), publish: editors.mayPublish(h.id) })) });
    }

    // How Halo's plugin shows that it is the one asking; see agentApi.
    if (path === 'agent') {
      if (req.method === 'POST') return sendJson(res, 200, { secret: agent.connect(), link: agent.link() });
      if (req.method === 'DELETE') agent.disconnect();
      else if (req.method !== 'GET') throw new HttpError(404, '没有这个接口');
      return sendJson(res, 200, { link: agent.link() });
    }

    // An editor's own: the keys of their agents, and the blog account they sign in with.
    const helperId = me.owner ? null : editors.helperOf(token(req));
    if (path === 'keys' || path.startsWith('keys/')) {
      let secret;
      if (req.method === 'POST' && path === 'keys') secret = editors.addKey(helperId, await readJson(req, 4096));
      else if (req.method === 'DELETE' && path !== 'keys') editors.removeKey(helperId, path.slice('keys/'.length));
      else if (req.method !== 'GET' || path !== 'keys') throw new HttpError(404, '没有这个接口');
      return sendJson(res, 200, { ...(secret && { secret }), mayPublish: editors.mayPublish(helperId), keys: editors.listKeys(helperId) });
    }
    if (path === 'account') {
      if (req.method === 'DELETE') editors.unbind(helperId, token(req));
      else if (req.method !== 'GET') throw new HttpError(404, '没有这个接口');
      return sendJson(res, 200, { enabled: accounts.enabled, account: editors.accountOf(helperId) });
    }

    const nameRoute = nameRoutes[`${req.method} ${path}`];
    if (nameRoute) return sendJson(res, 200, await nameRoute(url));

    const [collection, id] = path.split('/');
    const handler = consoleRoutes[`${req.method} ${path}`] ?? (id && consoleRoutes[`${req.method} ${collection}/:id`]);
    if (!handler) throw new HttpError(404, '没有这个接口');
    const extra = await store.as({ via: 'console', by: me.name, ownerOnly: path === 'import' }, () => handler(req, url, id, me));
    return sendJson(res, 200, { ...extra, me, state: accounts.mark(store.full()), claims: accounts.forConsole(), requests: accounts.machineRequests(), pages: pages.list(), updatedAt: store.updatedAt() });
  };

  /** For Halo's plugin, which reaches us over the containers' own network. The reverse proxy always says X-Real-IP. */
  const agentApi = async (req, res, path) => {
    if (req.headers['x-real-ip']) throw new HttpError(404, '页面不存在');
    if (!agent.allows((req.headers.authorization ?? '').match(/^Bearer (\S+)$/)?.[1])) throw new HttpError(401, '连接密钥不正确');
    if (req.method === 'GET' && path === 'tools') return sendJson(res, 200, agent.describe());
    if (req.method !== 'POST' || path !== 'call') throw new HttpError(404, '没有这个接口');
    const { tool, args, caller } = await readJson(req, 1024 * 1024);
    return sendJson(res, 200, await agent.call(tool, args, caller ?? {}));
  };

  const handle = async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const path = decodeURIComponent(url.pathname);
    if (path.startsWith('/api/console/')) return consoleApi(req, res, url, path.slice('/api/console/'.length));
    if (path === '/mcp') return mcp(req, res);
    if (path.startsWith('/api/agent/')) return agentApi(req, res, path.slice('/api/agent/'.length));
    const accountRoute = accounts.route(path);
    if (accountRoute) return accountRoute(req, res, url);
    // Asked for with POST, so that browsers also drop the copy of GET /api/feed they may hold.
    if (path === '/api/feed' && req.method === 'POST') return sendJson(res, 200, { notices: store.state().notices, ...(await feed.refresh()) });
    if (!['GET', 'HEAD'].includes(req.method)) throw new HttpError(405, '不支持的请求方式');

    if (path === '/' || path === '/index.html') return sendHouse(req, res);
    if (path === '/machines' || path === '/machines/') return sendMachines(req, res);
    const made = path.match(/^\/p\/([a-z0-9-]{2,40})(\/frame)?\/?$/);
    if (made) return sendEditorPage(req, res, url, made[1], Boolean(made[2]));
    if (path === '/console' || path === '/console/') {
      return send(res, 200, versioned(load(files.get('/console/index.html')).body.toString('utf8')), {
        'Content-Type': TYPES['.html'], 'Cache-Control': 'no-cache', 'Content-Security-Policy': withAvatars(CONSOLE_CSP), 'X-Robots-Tag': 'noindex',
        'Cross-Origin-Opener-Policy': 'same-origin', // whoever opened it in a new window has no hold on it
      });
    }
    const query = path.startsWith('/api/') && publicQueries.get(path.slice('/api/'.length));
    if (query) return sendJson(res, 200, await query.read(Object.fromEntries(url.searchParams)), query.headers);
    if (path === '/healthz') { store.updatedAt(); return send(res, 200, 'ok', { 'Content-Type': 'text/plain' }); }

    const icon = path.match(/^\/avatar\/([0-9a-f]{32})\.png$/);
    if (icon && store.hasUuid(icon[1])) {
      const png = await avatar(icon[1]);
      if (png) return send(res, 200, png, { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=21600' });
      return sendFile(req, res, files.get('/img/head.svg'), { 'Cache-Control': 'public, max-age=300' });
    }
    const logo = path.match(/^\/logo\/([\w-]+\.(?:svg|png|webp))$/);
    if (logo) {
      const builtIn = files.get(`/img/${logo[1]}`);
      const body = builtIn ? load(builtIn).body : await readFile(join(logoDir, logo[1])).catch(() => null);
      // Uploaded SVGs may contain anything: opened directly, they get no scripts and no origin.
      if (body) return send(res, 200, body, { 'Content-Type': TYPES[extname(logo[1])], 'Cache-Control': 'public, max-age=86400', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
    }
    const current = path.startsWith(`${version}/`);
    const file = files.get(current ? path.slice(version.length) : path);
    if (file && !path.endsWith('.html')) return sendFile(req, res, file, current && production ? { 'Cache-Control': 'public, max-age=31536000, immutable' } : {});
    throw new HttpError(404, '页面不存在');
  };

  const server = createServer((req, res) => {
    handle(req, res).catch((error) => {
      const status = error instanceof HttpError ? error.status : error instanceof InputError ? 422 : error instanceof URIError ? 400 : 500;
      if (status === 500) console.error(new Date().toISOString(), req.method, req.url.split('?')[0], error);
      if (res.headersSent) return res.destroy();
      if (status === 413) res.setHeader('Connection', 'close');
      return sendJson(res, status, { error: status === 500 ? '服务器内部错误' : error.message });
    });
  });
  server.requestTimeout = 30_000;
  return { server, store, auth, names };
}
