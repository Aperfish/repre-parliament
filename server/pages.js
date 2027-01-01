// Pages the editors' agents make and put online by themselves, at /p/<id>. Nobody here reads their code first, so a page
// runs in a sandbox without an origin: it has no cookies and no storage of this site, cannot ask the console anything,
// and can fetch nothing but what any visitor may. Around it stands a page of ours that says so and leads back.
import { createHash, randomBytes } from 'node:crypto';
import { fail, text } from './input.js';

const MAX_PAGES = 30;
const MAX_HTML = 300 * 1024;
const MAX_DATA = 200 * 1024;
const BODIES_PER_DAY = 300; // of all keys together: what was replaced is kept as long as the record of changes
const DAY_MS = 24 * 60 * 60 * 1000;
const DRAFT_MS = 2 * 60 * 60 * 1000;
const DRAFTS = 20; // they are kept in memory
const DRAFTS_PER_KEY = 3;

/** What a page may do. 'self' is this site; having no origin, the page counts as a stranger there all the same. */
export const SANDBOX = 'allow-scripts allow-popups allow-popups-to-escape-sandbox';
export const FRAME_CSP = [
  `sandbox ${SANDBOX}`, "default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'", "font-src 'self' data:",
  "img-src 'self' data: blob: https://zenoxs.cn https://map.zenoxs.cn", "connect-src 'self'", 'worker-src blob:', "base-uri 'none'", "form-action 'none'", "frame-ancestors 'self'",
].join('; ');

const bytes = (s) => Buffer.byteLength(s);
const kb = (n) => `${Math.round(n / 1024)} KB`;
const idOf = (value) => (/^[a-z0-9][a-z0-9-]{1,39}$/.test(value ?? '') ? value : fail('页面地址只能用 2 到 40 个小写字母、数字和连字符，例如 traffic-map'));
export const dataOf = (value) => {
  const s = JSON.stringify(value ?? null);
  return bytes(s) <= MAX_DATA ? s : fail(`页面数据最多 ${kb(MAX_DATA)}，现在是 ${kb(bytes(s))}`);
};
const htmlOf = (value) => {
  if (typeof value !== 'string' || !value.trim()) fail('页面内容不能为空');
  return bytes(value) <= MAX_HTML ? value : fail(`页面内容最多 ${kb(MAX_HTML)}，现在是 ${kb(bytes(value))}`);
};

export function openPages({ db, sql, change }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS pages (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
      html TEXT NOT NULL, data TEXT NOT NULL, -- hashes of page_bodies, so that the record of changes stays small
      online INTEGER NOT NULL DEFAULT 1, blocked INTEGER NOT NULL DEFAULT 0, -- blocked: the owner took it down, and only the owner brings it back
      author TEXT NOT NULL, updated_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS page_bodies (hash TEXT PRIMARY KEY, body TEXT NOT NULL, at INTEGER NOT NULL);
  `);
  const drafts = new Map(); // token -> { key, id, name, description, html, data, base, expires }
  const find = (id) => sql('SELECT * FROM pages WHERE id = ?').get(String(id ?? ''));
  const need = (id) => find(id) ?? fail(`没有“${String(id ?? '').slice(0, 40)}”这个页面`);
  const body = (hash) => sql('SELECT body FROM page_bodies WHERE hash = ?').get(hash).body;
  const live = () => { for (const [token, d] of drafts) if (d.expires < Date.now()) drafts.delete(token); return drafts; };

  /** Outside of any transaction that may be rolled back: a rehearsed change names bodies that must be there later. */
  const keep = (content) => {
    const hash = createHash('sha256').update(content).digest('hex').slice(0, 32);
    const known = sql('UPDATE page_bodies SET at = ? WHERE hash = ?').run(Date.now(), hash).changes;
    if (!known) {
      if (sql('SELECT COUNT(*) AS n FROM page_bodies WHERE at > ?').get(Date.now() - DAY_MS).n >= BODIES_PER_DAY) fail('今天页面改得太多了，请明天再来');
      sql('INSERT INTO page_bodies VALUES (?, ?, ?)').run(hash, content, Date.now());
    }
    return hash;
  };
  const prune = () => sql(`DELETE FROM page_bodies WHERE at < ? AND hash NOT IN (SELECT html FROM pages UNION SELECT data FROM pages)
    AND NOT EXISTS (SELECT 1 FROM changes WHERE instr(rows, page_bodies.hash))`).run(Date.now() - DAY_MS);
  const show = (p) => ({ id: p.id, name: p.name, description: p.description, online: Boolean(p.online), blocked: Boolean(p.blocked), author: p.author, updatedAt: p.updated_at });

  return {
    keep,
    list: () => sql('SELECT * FROM pages ORDER BY name').all().map(show),
    /** For everybody: only what is online. */
    listed: () => sql('SELECT id, name FROM pages WHERE online = 1 ORDER BY name').all().map((p) => ({ ...p })),
    get: (id) => show(need(id)),
    source: (id) => { const p = need(id); return { html: body(p.html), data: JSON.parse(body(p.data)) }; },

    /** What a visitor sees at /p/<id>, or what somebody with the address of a draft does; null when there is nothing. */
    view(id, token) {
      if (token) { const d = live().get(token); return d?.id === id ? { name: d.name, description: d.description, html: d.html, data: d.data, draft: true } : null; }
      const p = find(id);
      return p?.online ? { name: p.name, description: p.description, html: body(p.html), data: body(p.data), draft: false } : null;
    },
    /** `key` is whose draft it is. Gives the token that opens it. */
    draft(key, { page, name, description, html, edits, data, from }) {
      const id = idOf(page);
      const known = find(id);
      if (known?.blocked) fail('这个页面被站长下架了，请找站长恢复');
      const base = from ? live().get(from) : null;
      if (from && (base?.key !== key || base.id !== id)) fail('要接着改的那个预览不存在或已过期');
      let code = html !== undefined ? htmlOf(html) : base?.html ?? (known ? body(known.html) : fail('新页面要给出 html'));
      for (const [i, e] of (edits ?? []).entries()) {
        if (typeof e?.old_text !== 'string' || !e.old_text || typeof e.new_text !== 'string') fail(`第 ${i + 1} 处修改要有 old_text 和 new_text`);
        const times = code.split(e.old_text).length - 1;
        if (times !== 1) fail(`第 ${i + 1} 处修改的 old_text 在页面里出现了 ${times} 次，要正好一次`);
        code = code.replace(e.old_text, () => e.new_text);
      }
      const next = {
        key, id, html: htmlOf(code), base: known ? [known.html, known.data, known.name, known.description].join() : '',
        name: text(name ?? base?.name ?? known?.name, '标题', 24, { required: true }), description: text(description ?? base?.description ?? known?.description, '说明', 120),
        data: data !== undefined ? dataOf(data) : base?.data ?? (known ? body(known.data) : 'null'), expires: Date.now() + DRAFT_MS,
      };
      const own = [...live()].filter(([, d]) => d.key === key);
      if (own.length >= DRAFTS_PER_KEY) drafts.delete(own[0][0]);
      if (drafts.size >= DRAFTS) drafts.delete(drafts.keys().next().value);
      const token = randomBytes(18).toString('base64url');
      drafts.set(token, next);
      return { token, ...next, isNew: !known };
    },
    /** Puts a draft online just as it was shown. */
    publish(key, token, author) {
      const d = live().get(token);
      if (d?.key !== key) fail('这个预览不存在或已过期，请重新预览');
      const known = find(d.id);
      if (known?.blocked) fail('这个页面被站长下架了，请找站长恢复');
      if ((known ? [known.html, known.data, known.name, known.description].join() : '') !== d.base) fail('预览以后有人改过这个页面，请重新预览');
      if (!known && sql('SELECT COUNT(*) AS n FROM pages').get().n >= MAX_PAGES) fail(`页面最多 ${MAX_PAGES} 个，请先删掉不用的`);
      const [html, data] = [keep(d.html), keep(d.data)];
      change(() => sql(`INSERT INTO pages (id, name, description, html, data, online, author, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
        ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, html = excluded.html, data = excluded.data, online = 1, author = excluded.author, updated_at = excluded.updated_at`)
        .run(d.id, d.name, d.description, html, data, author, Date.now()));
      drafts.delete(token);
      prune();
      return d.id;
    },
    /** `hash` comes from keep(). */
    setData: (id, hash) => change(() => { sql('UPDATE pages SET data = ?, updated_at = ? WHERE id = ?').run(hash, Date.now(), need(id).id); }),
    setOnline: (id, online, owner) => change(() => {
      const p = need(id);
      if (p.blocked && !owner) fail('这个页面是站长下架的，只有站长能恢复');
      sql('UPDATE pages SET online = ?, blocked = ? WHERE id = ?').run(Number(online), Number(!online && owner), p.id);
    }),
    remove: (id, owner) => change(() => {
      const p = need(id);
      if (p.blocked && !owner) fail('这个页面是站长下架的，只有站长能删除');
      sql('DELETE FROM pages WHERE id = ?').run(p.id);
    }),
    /** A whole document: the page's own, with its data in front as window.tsl.data. */
    document: ({ html, data }) => `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><script>window.tsl={data:${data.replace(/</g, '\\u003c')}}</script>${html.replace(/^\uFEFF?\s*<!doctype[^>]*>/i, '')}`,
  };
}

/** What will not work in the sandbox, said before somebody wonders why. */
export function troubles(html) {
  const found = [];
  const outside = [...new Set([...html.matchAll(/(?:src|href)\s*=\s*["']?(https?:\/\/[^"'\s>]+)|(?:fetch|import|url)\s*\(\s*["'`]?(https?:\/\/[^"'`\s)]+)/gi)].filter((m) => !/^<?a\b/i.test(html.slice(html.lastIndexOf('<', m.index) + 1, m.index))).map((m) => URL.parse(m[1] ?? m[2])?.host).filter((h) => h && !['zenoxs.cn', 'map.zenoxs.cn', 'tsl.asatorina.top'].includes(h)))];
  if (outside.length) found.push(`从 ${outside.slice(0, 5).join('、')} 加载的东西会被拦住，请把代码和图片写进页面里。`);
  if (/\b(localStorage|sessionStorage|indexedDB|document\.cookie)\b/.test(html)) found.push('页面不能用 localStorage、sessionStorage、IndexedDB 和 cookie，用到会报错。');
  if (/<form\b/i.test(html)) found.push('表单不能提交，请用按钮和脚本处理。');
  return found;
}
