import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { FILL_STRATEGIES } from '../public/hemicycle.js';
import { openFormerNames, planRenames } from './former-names.js';
import { InputError, fail, httpUrl, integer, knownId, playerName, text } from './input.js';
import { openJournal } from './journal.js';
import { openMachines } from './machines.js';

const SEED = new URL('./seed.json', import.meta.url);
const BACKUPS_KEPT = 60;

export { InputError, playerName, text };
const uuidOf = (value) => {
  const s = String(value ?? '').replace(/-/g, '').trim().toLowerCase();
  if (s && !/^[0-9a-f]{32}$/.test(s)) fail('UUID 应为 32 位十六进制');
  return s || null;
};
const colorOf = (value) => (/^#[0-9a-f]{6}$/i.test(value ?? '') ? value.toUpperCase() : fail('颜色格式应为 #RRGGBB'));

const DEFAULT_TOWN = '千年科技';
const SETTINGS = {
  title: (v) => text(v, '标题', 24, { required: true }),
  subtitle: (v) => text(v, '副标题', 60),
  homeUrl: (v) => httpUrl(v, '博客链接'),
  profileUrl: (v) => {
    const s = httpUrl(v, '官网档案链接');
    return s.includes('{id}') ? s : fail('官网档案链接需要包含 {id}');
  },
  // Older exports know nothing of it; an empty one hides the town.
  town: (v) => text(v ?? DEFAULT_TOWN, '官网小镇名', 24),
  minRows: (v) => integer(v, 0, 30, '最少行数'),
  strategy: (v) => (FILL_STRATEGIES.includes(v) ? v : fail('未知的填充方式')),
  seatScale: (v) => (Number(v) >= 0.3 && Number(v) <= 1 ? Number(v) : fail('席位大小应在 0.3 到 1 之间')),
};

export function openStore(dir) {
  const backups = join(dir, 'backups');
  mkdirSync(backups, { recursive: true });
  mkdirSync(join(dir, 'logos'), { recursive: true });
  const db = new DatabaseSync(join(dir, 'parliament.db'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 3000;
    CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS helpers (id TEXT PRIMARY KEY, name TEXT NOT NULL, hash TEXT NOT NULL, created_at INTEGER NOT NULL, last_at INTEGER);
    CREATE TABLE IF NOT EXISTS agent_keys (
      id TEXT PRIMARY KEY, helper_id TEXT REFERENCES helpers(id) ON DELETE CASCADE, -- null: the owner's
      name TEXT NOT NULL, hash TEXT NOT NULL UNIQUE, write INTEGER NOT NULL, created_at INTEGER NOT NULL, last_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS accounts ( -- of the blog; see claims.js
      username TEXT PRIMARY KEY, display_name TEXT NOT NULL, avatar TEXT,
      registered_at INTEGER NOT NULL, -- on the blog; tells a re-registered name from its former owner
      last_login_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS owner_account (
      one INTEGER PRIMARY KEY CHECK (one = 1), username TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE, bound_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS factions (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, logo TEXT,
      description TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS members (
      id TEXT PRIMARY KEY, faction_id TEXT NOT NULL REFERENCES factions(id),
      name TEXT NOT NULL COLLATE NOCASE UNIQUE, uuid TEXT,
      title TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT '', position INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notices (
      id TEXT PRIMARY KEY, day TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', link TEXT NOT NULL DEFAULT ''
    );
  `);
  // Whose session it is: a helper's, or that of the main password.
  if (!db.prepare('PRAGMA table_info(sessions)').all().some((c) => c.name === 'helper_id')) db.exec('ALTER TABLE sessions ADD COLUMN helper_id TEXT REFERENCES helpers(id) ON DELETE CASCADE');
  const formerNames = openFormerNames(db);

  const statements = new Map();
  const sql = (query) => {
    if (!statements.has(query)) statements.set(query, db.prepare(query));
    return statements.get(query);
  };
  const getMeta = (key) => sql('SELECT value FROM meta WHERE key = ?').get(key)?.value;
  const setMeta = (key, value) => sql('INSERT INTO meta VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);

  const transaction = (work) => {
    if (db.isTransaction) return work(); // part of a larger change
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  };

  const state = () => {
    const members = formerNames.attach(sql('SELECT id, faction_id, name, uuid, title, bio FROM members ORDER BY position, rowid').all());
    return {
      settings: { town: DEFAULT_TOWN, ...JSON.parse(getMeta('settings')) },
      notices: sql('SELECT id, day, title, body, link FROM notices ORDER BY day DESC, rowid DESC').all().map((n) => ({ ...n })),
      factions: sql('SELECT id, name, color, logo, description FROM factions ORDER BY position, rowid').all().map((f) => ({
        ...f,
        members: members.filter((m) => m.faction_id === f.id).map(({ faction_id, ...m }) => ({ ...m })),
      })),
    };
  };

  /** Everything an editor can change, for the console, its exports and the daily copies. */
  const full = () => ({ ...state(), ...machines.listMachines() });

  /** Keep the state as it was before the first change of each day. */
  const backup = () => {
    const file = join(backups, `${new Date().toISOString().slice(0, 10)}.json`);
    if (existsSync(file)) return;
    writeFileSync(file, JSON.stringify(full(), null, 1));
    readdirSync(backups).filter((f) => f.endsWith('.json')).sort().slice(0, -BACKUPS_KEPT).forEach((f) => rmSync(join(backups, f)));
  };
  const journal = openJournal({ db, sql, getMeta, setMeta });
  const actor = new AsyncLocalStorage(); // who is behind what the program does right now; see journal.add
  let noted = false; // within an edit that is being written down as a whole
  const whole = (work) => { noted = true; try { return work(); } finally { noted = false; } };
  /** An edit the journal keeps. `change` is for those the public page shows, and for those that lead to them. */
  const recorded = (work) => (noted ? work() : transaction(() => {
    const before = journal.snapshot();
    const result = whole(work);
    journal.add(before, actor.getStore());
    return result;
  }));
  const change = (work) => {
    if (noted) return work();
    backup();
    return recorded(() => {
      const result = work();
      setMeta('updatedAt', new Date().toISOString());
      return result;
    });
  };
  /** What `work` would change, without changing it. It must not wait for anything. */
  const rehearse = (work) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const before = journal.snapshot();
      whole(work);
      const after = journal.snapshot();
      const rows = journal.compare(before, after);
      return { rows, lines: journal.describe(rows, before, after) };
    } finally { db.exec('ROLLBACK'); }
  };

  const machines = openMachines({ db, sql, change });

  const requireFaction = (id) => sql('SELECT * FROM factions WHERE id = ?').get(String(id ?? '')) ?? fail('派系不存在，请刷新页面');
  const requireMember = (id) => sql('SELECT * FROM members WHERE id = ?').get(String(id ?? '')) ?? fail('这名成员已不存在，请刷新页面');
  const memberIds = (factionId) => sql('SELECT id FROM members WHERE faction_id = ? ORDER BY position, rowid').all(factionId).map((m) => m.id);
  const seat = (factionId, ids) => ids.forEach((id, i) => sql('UPDATE members SET faction_id = ?, position = ? WHERE id = ?').run(factionId, i, id));
  const nameTaken = (name, exceptId = '') => sql('SELECT id FROM members WHERE name = ? AND id <> ?').get(name, exceptId);

  const noticeOf = (n) => ({
    day: /^\d{4}-\d\d-\d\d$/.test(n.day ?? '') && !Number.isNaN(Date.parse(n.day)) ? n.day : fail('日期不正确'),
    title: text(n.title, '标题', 80, { required: true }), body: text(n.body, '正文', 2000), link: httpUrl(n.link, '链接'),
  });
  const insertNotice = (id, n) => sql('INSERT INTO notices VALUES (?, ?, ?, ?, ?)').run(id, n.day, n.title, n.body, n.link);

  const replaceAll = (data) => {
    const factions = Array.isArray(data?.factions) ? data.factions : fail('文件里没有派系数据');
    if (factions.length > 60) fail('派系数量过多');
    const settings = {};
    for (const [key, parse] of Object.entries(SETTINGS)) settings[key] = parse(data.settings?.[key]);
    db.exec('DELETE FROM members; DELETE FROM factions;');
    factions.forEach((f, fi) => {
      const id = /^[\w-]{1,40}$/.test(f.id ?? f.key ?? '') ? f.id ?? f.key : randomUUID();
      sql('INSERT INTO factions VALUES (?, ?, ?, ?, ?, ?)').run(
        id, text(f.name, '派系名称', 24, { required: true }), colorOf(f.color),
        /^[\w.-]{1,80}$/.test(f.logo ?? '') ? f.logo : null, text(f.description, '派系说明', 400), fi,
      );
      (Array.isArray(f.members) ? f.members : []).forEach((m, mi) => {
        const name = playerName(m.name);
        if (nameTaken(name)) fail(`玩家 ID “${name}”重复`);
        sql('INSERT INTO members VALUES (?, ?, ?, ?, ?, ?, ?)').run(
          knownId(m.id) ?? randomUUID(), id, name, uuidOf(m.uuid),
          text(m.title, '职务', 40), text(m.bio, '简介', 600), mi,
        );
        // A file without former names (older exports) leaves the known ones alone.
        if (uuidOf(m.uuid) && Array.isArray(m.formerNames)) formerNames.replace(uuidOf(m.uuid), m.formerNames.slice(0, 100).map(playerName));
      });
    });
    setMeta('settings', JSON.stringify(settings));
    machines.replaceMachines(data);
    // As with former names: a file from before there were notices leaves them alone.
    if (Array.isArray(data.notices)) {
      if (data.notices.length > 1000) fail('公告数量过多');
      db.exec('DELETE FROM notices');
      const ids = new Set();
      for (const n of data.notices.toReversed()) {
        const id = /^[\w-]{1,40}$/.test(n?.id ?? '') && !ids.has(n.id) ? n.id : randomUUID();
        ids.add(id);
        insertNotice(id, noticeOf(n ?? {}));
      }
    }
  };

  if (!getMeta('settings')) {
    transaction(() => {
      replaceAll(JSON.parse(readFileSync(SEED, 'utf8')));
      setMeta('updatedAt', new Date().toISOString());
    });
  }

  return {
    db, sql, transaction, change, recorded, // for claims.js and machines.js, which keep their own tables in the same file
    close: () => db.close(),
    state,
    full,
    ...machines,
    updatedAt: () => getMeta('updatedAt'),

    /** Runs `work`, and whatever it waits for, in the name of `who`. */
    as: (who, work) => actor.run(who, work),
    rehearse,
    /** Writes what was rehearsed; refuses if any of it was changed meanwhile. */
    commit(rows) {
      change(() => journal.write(rows, 'before', 'after'));
      return journal.list({ limit: 1 }).changes[0].id;
    },
    summarise: journal.summarise,
    /** An edit only the owner may take back. */
    forOwner: (work) => actor.run({ ...actor.getStore(), ownerOnly: true }, work),
    listChanges: journal.list,
    getChange: journal.get,
    undoChange(id, mayUndo) {
      const { change: gone, rows } = journal.forUndo(id, mayUndo);
      const note = `撤销 #${gone.id}：${gone.note || gone.summary}`.slice(0, 300);
      return actor.run({ ...actor.getStore(), note, undoes: gone.id, ownerOnly: Boolean(gone.owner_only) }, () => transaction(() => {
        const newest = () => sql('SELECT MAX(id) AS id FROM changes').get().id;
        const before = newest();
        change(() => journal.write(rows, 'after', 'before'));
        if (newest() === before) fail('现在已经是这条改动之前的样子了');
        journal.settle(gone, newest());
      }));
    },

    hasUuid: (uuid) => Boolean(sql('SELECT 1 FROM members WHERE uuid = ?').get(uuid)),

    getPasswordHash: () => getMeta('passwordHash'),
    /** A new main password also shuts out whoever came by the owner's blog account or left a key for an agent. */
    setPasswordHash: (hash) => transaction(() => {
      setMeta('passwordHash', hash);
      db.exec('DELETE FROM owner_account; DELETE FROM agent_keys WHERE helper_id IS NULL;');
    }),
    /** False when the helper is not there any more. */
    addSession: (hash, expiresAt, helperId) => transaction(() => {
      sql('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
      if (helperId && !sql('UPDATE helpers SET last_at = ? WHERE id = ?').run(Date.now(), helperId).changes) return false;
      sql('INSERT INTO sessions (token_hash, expires_at, helper_id) VALUES (?, ?, ?)').run(hash, expiresAt, helperId);
      return true;
    }),
    sessionOf(hash) {
      const session = sql('SELECT helper_id, name FROM sessions LEFT JOIN helpers ON helpers.id = helper_id WHERE token_hash = ? AND expires_at > ?').get(hash, Date.now());
      return session ? { owner: session.helper_id === null, name: session.name } : null;
    },
    removeSession: (hash) => sql('DELETE FROM sessions WHERE token_hash = ?').run(hash),
    clearSessions: () => sql('DELETE FROM sessions').run(),
    // Never part of an export or a daily copy.
    listHelpers: () => sql('SELECT id, name, hash, created_at AS createdAt, last_at AS lastAt FROM helpers ORDER BY created_at, rowid').all().map((h) => ({ ...h })),
    addHelper: ({ id, name, hash }) => { sql('INSERT INTO helpers (id, name, hash, created_at) VALUES (?, ?, ?, ?)').run(id, name, hash, Date.now()); },
    removeHelper: (id) => sql('DELETE FROM helpers WHERE id = ?').run(id).changes > 0,

    /** Names the caller may add; throws before anything is written. */
    checkNewNames(factionId, names) {
      requireFaction(factionId);
      const list = (Array.isArray(names) ? names : []).map(playerName);
      if (!list.length) fail('请填写至少一个玩家 ID');
      if (list.length > 200) fail('一次最多添加 200 人');
      const seen = new Set();
      for (const name of list) {
        const key = name.toLowerCase();
        if (seen.has(key)) fail(`“${name}”填写了两次`);
        if (nameTaken(name)) fail(`“${name}”已经在席`);
        seen.add(key);
      }
      return list;
    },
    addMembers: (factionId, people) => change(() => {
      requireFaction(factionId);
      const ids = memberIds(factionId);
      const added = people.map(({ name, uuid }) => {
        if (nameTaken(name)) fail(`“${name}”已经在席`);
        const id = randomUUID();
        sql("INSERT INTO members VALUES (?, ?, ?, ?, '', '', 0)").run(id, factionId, playerName(name), uuidOf(uuid));
        return id;
      });
      seat(factionId, [...ids, ...added]);
      return added;
    }),
    updateMember: (id, patch) => change(() => {
      const m = requireMember(id);
      const name = 'name' in patch ? playerName(patch.name) : m.name;
      const uuid = 'uuid' in patch ? uuidOf(patch.uuid) : m.uuid;
      if (nameTaken(name, id)) fail(`“${name}”已经在席`);
      if (Array.isArray(patch.forgetNames)) patch.forgetNames.forEach((old) => formerNames.remove(m.uuid ?? '', String(old)));
      formerNames.note(m, { name, uuid });
      sql('UPDATE members SET name = ?, uuid = ?, title = ?, bio = ? WHERE id = ?').run(
        name,
        uuid,
        'title' in patch ? text(patch.title, '职务', 40) : m.title,
        'bio' in patch ? text(patch.bio, '简介', 600) : m.bio,
        id,
      );
      if ('factionId' in patch || 'index' in patch) {
        const target = requireFaction(patch.factionId ?? m.faction_id).id;
        const ids = memberIds(target).filter((other) => other !== id);
        const index = patch.index == null ? ids.length : integer(patch.index, 0, 100000, '席次');
        ids.splice(Math.min(index, ids.length), 0, id);
        seat(target, ids);
        if (target !== m.faction_id) seat(m.faction_id, memberIds(m.faction_id));
      }
    }),
    /** Puts several members at the end of one faction, in the order given; who is there already stays put. Returns how the
     *  factions were arranged before, for arrangeMembers to undo it. */
    moveMembers: (ids, factionId) => change(() => {
      const target = requireFaction(factionId).id;
      const chosen = [...new Set(Array.isArray(ids) ? ids : [])].map(requireMember);
      if (!chosen.length) fail('请先选择成员');
      const moving = chosen.filter((m) => m.faction_id !== target);
      const before = [...new Set([target, ...moving.map((m) => m.faction_id)])].map((id) => ({ factionId: id, ids: memberIds(id) }));
      seat(target, [...memberIds(target), ...moving.map((m) => m.id)]);
      for (const { factionId: id } of before) seat(id, memberIds(id));
      return { moved: moving.length, before };
    }),
    /** Members deleted since are left out, and those who came since go to the end. */
    arrangeMembers: (groups) => change(() => {
      const list = (Array.isArray(groups) ? groups : fail('请求格式不正确')).map((g) => ({ id: requireFaction(g?.factionId).id, ids: (Array.isArray(g.ids) ? g.ids : []).map(String) }));
      const listed = new Set(list.flatMap((g) => g.ids));
      const here = new Set(sql('SELECT id FROM members').all().map((m) => m.id));
      for (const { id, ids } of list) seat(id, [...ids.filter((m) => here.has(m)), ...memberIds(id).filter((m) => !listed.has(m))]);
    }),
    /** `current`: Map of UUID -> the name Mojang has now. Returns { renamed, blocked }, see planRenames. */
    renameMembers(current) {
      const plan = planRenames(sql('SELECT id, name, uuid FROM members ORDER BY position, rowid').all(), current);
      if (plan.renamed.length) {
        change(() => {
          // Every old name is released first, so that two players can swap theirs.
          for (const r of plan.renamed) sql('UPDATE members SET name = ? WHERE id = ?').run(`~${r.id}`, r.id);
          for (const r of plan.renamed) {
            sql('UPDATE members SET name = ? WHERE id = ?').run(r.to, r.id);
            formerNames.note({ name: r.from, uuid: r.uuid }, { name: r.to, uuid: r.uuid });
          }
        });
      }
      return plan;
    },
    getNameReport: () => JSON.parse(getMeta('nameReport') ?? 'null'),
    setNameReport: (report) => setMeta('nameReport', JSON.stringify(report)),
    /** Whether claims on members may take effect without an editor; see claims.js. On unless it was switched off. */
    getAutoApprove: () => getMeta('autoApprove') !== 'off',
    setAutoApprove: (on) => recorded(() => setMeta('autoApprove', on ? 'on' : 'off')),
    /** The secret Halo's plugin shows when it passes on what an agent asks for; only its hash is kept. */
    getAgentLink: () => JSON.parse(getMeta('agentLink') ?? 'null'),
    setAgentLink: (link) => setMeta('agentLink', JSON.stringify(link)),
    /** Returns what restoreMember needs to undo the deletion. */
    removeMember: (id) => change(() => {
      const m = requireMember(id);
      const index = memberIds(m.faction_id).indexOf(id);
      sql('DELETE FROM members WHERE id = ?').run(id);
      const { faction_id: factionId, position, ...rest } = m;
      return { ...rest, factionId, index };
    }),
    restoreMember: (m) => change(() => {
      const factionId = requireFaction(m.factionId).id;
      const name = playerName(m.name);
      if (nameTaken(name)) fail(`“${name}”已经在席`);
      // The old id comes back too: a claim on a member without a UUID hangs on it.
      const id = /^[\w-]{1,40}$/.test(m.id ?? '') && !sql('SELECT 1 FROM members WHERE id = ?').get(m.id) ? m.id : randomUUID();
      const ids = memberIds(factionId);
      sql('INSERT INTO members VALUES (?, ?, ?, ?, ?, ?, 0)').run(id, factionId, name, uuidOf(m.uuid), text(m.title, '职务', 40), text(m.bio, '简介', 600));
      ids.splice(Math.min(integer(m.index, 0, 100000, '席次'), ids.length), 0, id);
      seat(factionId, ids);
    }),

    addFaction: (f) => change(() => {
      const id = randomUUID();
      const position = sql('SELECT COALESCE(MAX(position), -1) + 1 AS next FROM factions').get().next;
      sql('INSERT INTO factions VALUES (?, ?, ?, NULL, ?, ?)').run(id, text(f.name, '派系名称', 24, { required: true }), colorOf(f.color), text(f.description, '派系说明', 400), position);
      return id;
    }),
    updateFaction: (id, patch) => change(() => {
      const f = requireFaction(id);
      sql('UPDATE factions SET name = ?, color = ?, description = ? WHERE id = ?').run(
        'name' in patch ? text(patch.name, '派系名称', 24, { required: true }) : f.name,
        'color' in patch ? colorOf(patch.color) : f.color,
        'description' in patch ? text(patch.description, '派系说明', 400) : f.description,
        id,
      );
      if ('index' in patch) {
        const ids = sql('SELECT id FROM factions ORDER BY position, rowid').all().map((row) => row.id).filter((other) => other !== id);
        ids.splice(Math.min(integer(patch.index, 0, 1000, '顺序'), ids.length), 0, id);
        ids.forEach((other, i) => sql('UPDATE factions SET position = ? WHERE id = ?').run(i, other));
      }
    }),
    setLogo: (id, logo) => change(() => {
      requireFaction(id);
      sql('UPDATE factions SET logo = ? WHERE id = ?').run(logo, id);
    }),
    removeFaction: (id) => change(() => {
      requireFaction(id);
      if (memberIds(id).length) fail('这个派系还有成员，请先把他们移走或删除');
      sql('DELETE FROM factions WHERE id = ?').run(id);
    }),
    updateSettings: (patch) => change(() => {
      const settings = state().settings;
      for (const [key, parse] of Object.entries(SETTINGS)) if (key in patch) settings[key] = parse(patch[key]);
      setMeta('settings', JSON.stringify(settings));
    }),
    importAll: (data) => change(() => replaceAll(data)),

    addNotice: (n) => change(() => { const id = randomUUID(); insertNotice(id, noticeOf(n)); return id; }),
    updateNotice: (id, patch) => change(() => {
      const known = sql('SELECT * FROM notices WHERE id = ?').get(id) ?? fail('这条公告已不存在，请刷新页面');
      const n = noticeOf({ ...known, ...patch });
      sql('UPDATE notices SET day = ?, title = ?, body = ?, link = ? WHERE id = ?').run(n.day, n.title, n.body, n.link, id);
    }),
    /** Returns the notice, so that the deletion can be undone by adding it again. */
    removeNotice: (id) => change(() => {
      const { id: gone, ...n } = sql('SELECT * FROM notices WHERE id = ?').get(id) ?? fail('这条公告已不存在，请刷新页面');
      sql('DELETE FROM notices WHERE id = ?').run(gone);
      return n;
    }),

    /** What feed.js last fetched. Not an edit: it neither makes a backup nor counts as a change. */
    getFeed: (key) => JSON.parse(getMeta(`feed:${key}`) ?? 'null'),
    setFeed: (key, value) => setMeta(`feed:${key}`, JSON.stringify(value)),
  };
}
