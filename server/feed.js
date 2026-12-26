// What the page shows below the chamber besides the console's own notices: the official site's page about the town,
// its update log, and the blog's posts. Each is fetched by the server, kept in the database, and shown as it last was
// while the other side is slow or down.
const OFFICIAL = 'https://zenoxs.cn';
const MINUTE = 60_000;
const RETRY = 5 * MINUTE;
const WAIT = 8000;
const MAX_BYTES = 4 * 1024 * 1024;
const HEADERS = { 'User-Agent': 'repre-parliament', 'Accept-Language': 'zh-CN' };

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const unescape = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, dec, hex, name) => {
  if (name) return ENTITIES[name.toLowerCase()] ?? all;
  const code = dec ? Number(dec) : parseInt(hex, 16);
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
});
const plain = (html) => unescape(html.replace(/<!--[\s\S]*?-->|<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();
const clip = (s, max) => { const c = [...s]; return c.length > max ? `${c.slice(0, max - 1).join('').trimEnd()}…` : s; };
const string = (v, max) => (typeof v === 'string' && v.trim() ? clip(v.trim(), max) : null);
const count = (v) => (Number.isFinite(v) && v >= 0 ? Math.round(v) : null);
const date = (v) => (Number.isNaN(Date.parse(v)) ? null : new Date(v).toISOString());

const bare = (name) => String(name ?? '').replace(/[『』「」【】《》\s]/g, '');
const STATUS = { RECRUITING: '招新中', CLOSED: '不招新', FULL: '暂满' };

/** One town out of the official site's list. The contact number in it stays on the official site. */
export function parseTown(body, wanted) {
  const towns = JSON.parse(body)?.data?.towns;
  if (!Array.isArray(towns)) throw new Error('no towns in the reply');
  const t = towns.find((town) => bare(town?.name) === bare(wanted));
  if (!t) return null;
  const letters = (Array.isArray(t.nameSegments) ? t.nameSegments : [])
    .filter((s) => typeof s?.text === 'string' && /^#[\da-f]{6}$/i.test(s.color) && bare(s.text)).slice(0, 24)
    .map((s) => ({ text: bare(s.text), color: s.color }));
  const uuid = String(t.leader?.uuid ?? '').replace(/-/g, '').toLowerCase();
  return {
    name: bare(t.name), letters,
    status: STATUS[t.displayStatus] ?? null,
    intro: string(t.intro, 600), requirements: string(t.requirements, 1000),
    members: count(t.memberCount), limit: count(t.memberLimit), prosperity: count(t.monthProsperityDegree),
    founded: date(t.townCreatedAt), updated: date(t.updatedAt),
    leader: string(t.leader?.name, 32) && { name: string(t.leader.name, 32), uuid: /^[\da-f]{32}$/.test(uuid) ? uuid : null },
  };
}

/** The update log as days, newest first: [{ day, items: [{ kind, time, text }] }]. Entries still planned are left out. */
export function parseUpdates(html, days = 10) {
  const from = html.indexOf('data-updates-panel="live"');
  const to = html.indexOf('data-updates-panel="planned"', from);
  const live = html.slice(Math.max(0, from), to > from ? to : undefined);
  const byDay = new Map();
  for (const [, kind, at, time, text] of live.matchAll(/<span[^>]*>([^<]{1,12})<\/span>\s*<time dateTime="(\d{4}-\d\d-\d\d)T(\d\d:\d\d)[^"]*"[^>]*>[^<]*<\/time>\s*<\/div>\s*<div[^>]*>([\s\S]*?)<\/div>/gi)) {
    const item = { kind: plain(kind), time, text: clip(plain(text), 110) };
    if (!item.text) continue;
    if (!byDay.has(at)) byDay.set(at, []);
    byDay.get(at).push(item);
  }
  if (!byDay.size) throw new Error('no entries in the update log');
  return [...byDay].sort(([a], [b]) => (a < b ? 1 : -1)).slice(0, days)
    .map(([day, items]) => ({ day, items: items.sort((a, b) => (a.time < b.time ? 1 : -1)).slice(0, 12), total: items.length }));
}

/** The blog's RSS feed: [{ day, title, text, link }]. */
export function parsePosts(xml, max = 8) {
  const posts = [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, item]) => {
    const read = (tag) => {
      const raw = item.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))?.[1].trim() ?? '';
      const cdata = raw.match(/^<!\[CDATA\[([\s\S]*)\]\]>$/);
      return plain(cdata ? cdata[1] : unescape(raw));
    };
    const at = Date.parse(read('pubDate'));
    // The day as readers in China see it.
    return { day: Number.isNaN(at) ? null : new Date(at + 8 * 60 * MINUTE).toISOString().slice(0, 10), title: clip(read('title'), 80), text: clip(read('description'), 110), link: read('link') };
  }).filter((p) => p.day && p.title && /^https?:\/\/\S+$/.test(p.link));
  if (!posts.length) throw new Error('no posts in the feed');
  return posts.sort((a, b) => (a.day < b.day ? 1 : -1)).slice(0, max);
}

export function createFeed({ store, fetch = globalThis.fetch, blogUrl, now = Date.now, wait = WAIT }) {
  const town = () => store.state().settings.town;
  const sources = {
    town: { url: () => town() && `${OFFICIAL}/api/towns/recruitment`, every: 30 * MINUTE, parse: (body) => parseTown(body, town()), about: town },
    updates: { url: () => `${OFFICIAL}/updates`, every: 60 * MINUTE, parse: (body) => parseUpdates(body) },
    posts: { url: () => blogUrl && `${blogUrl}/rss.xml`, every: 30 * MINUTE, parse: (body) => parsePosts(body) },
  };
  const pending = new Map();
  const failedAt = new Map();

  const load = async (key) => {
    const { url, parse, about } = sources[key];
    const subject = about?.();
    try {
      const res = await fetch(url(), { headers: HEADERS, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new Error(`status ${res.status}`);
      const body = await res.text();
      if (body.length > MAX_BYTES) throw new Error('reply too large');
      store.setFeed(key, { at: now(), about: subject, data: parse(body) });
      failedAt.delete(key);
    } catch (error) {
      failedAt.set(key, now());
      console.error(new Date().toISOString(), `feed ${key}:`, error.message);
    }
  };
  const refresh = (key) => {
    if (!pending.has(key)) pending.set(key, load(key).finally(() => pending.delete(key)));
    return pending.get(key);
  };

  /** Everything known now. Old data is returned at once and renewed behind it; only what is missing is waited for. */
  return async function read() {
    const missing = [];
    for (const [key, { url, every, about }] of Object.entries(sources)) {
      if (!url()) continue;
      const known = store.getFeed(key);
      const usable = known && known.about === about?.();
      if (usable && now() - known.at < every) continue;
      if (now() - (failedAt.get(key) ?? -Infinity) < RETRY) continue;
      const job = refresh(key);
      if (!usable) missing.push(job);
    }
    if (missing.length) await Promise.race([Promise.all(missing), new Promise((resolve) => { setTimeout(resolve, wait).unref(); })]);
    return Object.fromEntries(Object.entries(sources).map(([key, { url, about }]) => {
      const known = url() ? store.getFeed(key) : null;
      return [key, known && known.about === about?.() ? known.data : null];
    }));
  };
}
