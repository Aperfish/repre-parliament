// What the pages show from other sites. From the official one: its page about the town, its update log, what the
// members post in its community, and the outlines and landmarks on its map. From the blog: its privacy policy and terms, for the foot of the page. Each is fetched
// by the server, kept in the database, and shown as it last was while the other side is slow or down.
const OFFICIAL = 'https://zenoxs.cn';
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const RETRY = 5 * MINUTE;
const AGAIN = MINUTE; // between two rounds that visitors ask for, all of them together
const NEWS = ['updates', 'community']; // what they can ask for
const WAIT = 8000;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_PAGES = 40; // of the community, 30 posts each
const WORLDS = ['world', 'world_nether', 'world_the_end'];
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
const dayInChina = (v) => new Date(Date.parse(v) + 8 * 60 * MINUTE).toISOString().slice(0, 10);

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

const PHOTO = /^\/uploads\/[\w./-]+\.(?:webp|png|jpe?g|gif|avif)$/i;
const bareUuid = (v) => { const id = String(v ?? '').replace(/-/g, '').toLowerCase(); return /^[\da-f]{32}$/.test(id) ? id : null; };

/** One page of the official site's community: what is public in it, reduced to what this site shows. */
export function parseCommunity(body) {
  const data = JSON.parse(body)?.data;
  if (!Array.isArray(data?.posts)) throw new Error('no posts in the reply');
  const open = data.posts.filter((p) => /^\d+$/.test(p?.id) && p.visibility === 'public' && p.status === 'published' && date(p.publishedAt) && date(p.bumpedAt));
  const posts = open.map((p) => {
    const photos = (Array.isArray(p.media) ? p.media : []).filter((m) => typeof m?.url === 'string' && PHOTO.test(m.url) && !m.url.includes('..'));
    return {
      id: p.id, at: date(p.publishedAt), bumped: date(p.bumpedAt), uuid: bareUuid(p.author?.mcUuid), name: string(p.author?.mcName, 32),
      title: string(p.title, 80),
      // Longer posts may use a little Markdown; only the words are kept.
      text: string(String(p.content ?? '').replace(/!?\[([^\]]*)\]\([^)\s]*\)/g, '$1').replace(/\*\*/g, '').replace(/\r/g, '').replace(/\n{2,}/g, '\n'), 400),
      photos: photos.slice(0, 4).map((m) => ({ src: m.url, width: count(m.width), height: count(m.height) })), count: photos.length,
      likes: count(p.likeCount) ?? 0, comments: count(p.commentCount) ?? 0,
    };
  });
  return { posts, next: typeof data.nextCursor === 'string' && data.posts.length ? data.nextCursor : null };
}

const POLICIES = { privacy: 'privacyContent', terms: 'termsContent' }; // their places in the blog's theme
/** The blog's two policies as lines. Addresses that Cloudflare scrambled stay so, as {mail:...}, until a browser shows them. */
export function parsePolicies(html) {
  return Object.fromEntries(Object.entries(POLICIES).map(([key, id]) => {
    const body = html.match(new RegExp(`<div id="${id}"[^>]*>([\\s\\S]*?)</div>`))?.[1] ?? '';
    const lines = body.replace(/<a[^>]*data-cfemail="([\da-f]{4,200})"[^>]*>[\s\S]*?<\/a>/gi, '{mail:$1}').split('\n').map((line) => clip(plain(line), 800)).filter(Boolean);
    if (!lines.length) throw new Error(`no ${key} text`);
    return [key, lines.slice(0, 120)];
  }));
}

/** What players had put on the server's map: outlines of buildings and areas, roads, and landmarks with their names. */
export function parsePlaces(world, body) {
  const sets = JSON.parse(body);
  if (!Array.isArray(sets)) throw new Error('no marker sets in the reply');
  const point = ([x, z]) => (Number.isFinite(x) && Number.isFinite(z) ? [Math.round(x), Math.round(z)] : null);
  const line = (points) => (Array.isArray(points) ? points : []).slice(0, 400).map((p) => point(p.length > 2 ? [p[0], p[2]] : p)).filter(Boolean);
  return sets.flatMap((set) => (Array.isArray(set?.markers) ? set.markers : []).slice(0, 2000).flatMap((m) => {
    const name = string(m?.label, 40);
    if (m?.type === 'shape') { const points = line(m.polygon); return points.length > 2 ? [{ kind: 'area', world, name, points }] : []; }
    if (m?.type === 'line') { const points = line(m.points); return points.length > 1 ? [{ kind: 'road', world, name, points }] : []; }
    const at = m?.type === 'poi' && /landmark/.test(set.id) && name && point([m.x, m.z]);
    return at ? [{ kind: 'landmark', world, name, points: [at] }] : [];
  }));
}

// Members are known by UUID, so posts follow them through a new name; only those without one go by name.
const keyOf = (member) => member.uuid ?? member.name.toLowerCase();
const authorOf = (post, byKey) => byKey.get(post.uuid) ?? byKey.get(post.name?.toLowerCase());

/**
 * What the members wrote in the community, newest first. The community can only be read from its latest activity
 * backwards, so most rounds stop where the last one began. Once a day, or when somebody new has a seat, it is read
 * whole: that finds older posts and drops the ones taken down since.
 */
export async function readCommunity({ get, members, known, now, pause = 250 }) {
  const byKey = new Map(members.map((m) => [keyOf(m), m]));
  const whole = !known || now - known.whole >= DAY || [...byKey.keys()].some((key) => !known.members.includes(key));
  const found = [];
  let cursor = null;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    if (page) await new Promise((resolve) => { setTimeout(resolve, pause); });
    const { posts, next } = parseCommunity(await get(`${OFFICIAL}/api/community/posts?limit=30${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`));
    found.push(...posts);
    cursor = next;
    if (!cursor || (!whole && found.length && found.at(-1).bumped <= known.newest)) break;
  }
  const seen = new Set(found.map((p) => p.id));
  const older = whole || !cursor ? [] : known.posts.filter((p) => !seen.has(p.id) && p.bumped <= found.at(-1).bumped);
  return {
    whole: whole ? now : known.whole, newest: found[0]?.bumped ?? '', members: [...byKey.keys()],
    posts: [...found.filter((p) => authorOf(p, byKey)), ...older].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 60),
  };
}
function showCommunity({ posts }, members) {
  const byKey = new Map(members.map((m) => [keyOf(m), m]));
  return posts.flatMap(({ uuid, bumped, ...post }) => {
    const member = authorOf({ uuid, name: post.name }, byKey);
    return member ? [{ ...post, name: member.name, member: member.id, day: dayInChina(post.at), link: `${OFFICIAL}/community/${post.id}` }] : [];
  });
}

export function createFeed({ store, fetch = globalThis.fetch, now = Date.now, wait = WAIT, pause }) {
  const within = (jobs, ms) => Promise.race([Promise.all(jobs), new Promise((resolve) => { setTimeout(resolve, ms).unref(); })]);
  const town = () => store.state().settings.town;
  const blog = () => store.state().settings.homeUrl;
  const members = () => store.state().factions.flatMap((f) => f.members);
  const get = async (url) => {
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`status ${res.status}`);
    const body = await res.text();
    if (body.length > MAX_BYTES) throw new Error('reply too large');
    return body;
  };
  const sources = {
    town: { on: town, about: town, every: 30 * MINUTE, load: async () => parseTown(await get(`${OFFICIAL}/api/towns/recruitment`), town()) },
    updates: { every: 60 * MINUTE, load: async () => parseUpdates(await get(`${OFFICIAL}/updates`)) },
    community: { every: 15 * MINUTE, load: (known) => readCommunity({ get, members: members(), known, now: now(), pause }), show: (data) => showCommunity(data, members()) },
    places: { apart: true, every: 6 * 60 * MINUTE, load: async () => (await Promise.all(WORLDS.map(async (world) => parsePlaces(world, await get(`https://map.zenoxs.cn/api/v1/worlds/${world}/marker-sets`))))).flat() },
    policies: { on: blog, about: blog, every: 12 * 60 * MINUTE, load: async () => parsePolicies(await get(blog())) },
  };
  const pending = new Map();
  const failedAt = new Map();

  const load = async (key) => {
    const { load: ask, about } = sources[key];
    const subject = about?.();
    try {
      store.setFeed(key, { at: now(), about: subject, data: await ask(store.getFeed(key)?.data) });
      failedAt.delete(key);
    } catch (error) {
      failedAt.set(key, now());
      console.error(new Date().toISOString(), `feed ${key}:`, error.message);
    }
  };
  const renew = (key) => {
    if (!pending.has(key)) pending.set(key, load(key).finally(() => pending.delete(key)));
    return pending.get(key);
  };

  const front = Object.keys(sources).filter((key) => !sources[key].apart); // what the front page asks for
  const shown = (keys = front) => Object.fromEntries(keys.map((key) => {
    const { on, about, show = (data) => data } = sources[key];
    const known = on && !on() ? null : store.getFeed(key);
    return [key, known?.data && known.about === about?.() ? show(known.data) : null];
  }));

  /** Everything known now. Old data is returned at once and renewed behind it; only what is missing is waited for. */
  const read = async (keys = front, patience = wait) => {
    const missing = [];
    for (const key of keys) {
      const { on, every, about } = sources[key];
      if (on && !on()) continue;
      const known = store.getFeed(key);
      const usable = known && known.about === about?.();
      if (usable && now() - known.at < every) continue;
      if (now() - (failedAt.get(key) ?? -Infinity) < RETRY) continue;
      const job = renew(key);
      if (!usable) missing.push(job);
    }
    if (missing.length && patience) await within(missing, patience);
    return shown(keys);
  };

  /** The news read again because a visitor asked, unless that was just done. `stale` names what could not be renewed. */
  const refresh = async () => {
    const since = now() - AGAIN;
    const due = NEWS.filter((key) => Math.max(store.getFeed(key)?.at ?? 0, failedAt.get(key) ?? 0) <= since);
    // One that is still running when the time is up goes on, and the next round shows it.
    for (const key of due) renew(key);
    await within(NEWS.map((key) => pending.get(key)), 2 * wait);
    return { ...shown(), stale: NEWS.filter((key) => pending.has(key) || failedAt.has(key)) };
  };

  return { read, refresh };
}
