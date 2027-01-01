// What was changed, by whom, and how to take it back. Every edit goes through store.change(), which compares the tables
// below before and after it. The rows that differ are kept: they undo the edit, and for a batch that was only rehearsed
// they are the edit, so what gets written is exactly what was shown.
import { fail } from './input.js';

const KEPT_MS = 180 * 24 * 60 * 60 * 1000;
const PAGE = 40;
const CONSTRAINT = 19; // SQLite's code for a broken UNIQUE or REFERENCES

// `loose` columns only put things in order. They shift whenever a neighbour comes or goes, so they never stand in the way.
// Parents come before the rows that point to them.
const TABLES = [
  { name: 'factions', what: '派系', loose: ['position'], fields: { name: '名称', color: '颜色', logo: '徽标', description: '说明' } },
  { name: 'members', what: '成员', loose: ['position'], unique: true, fields: { name: 'ID', uuid: 'UUID', faction_id: '派系', title: '职务', bio: '简介' } },
  { name: 'former_names', what: '曾用名', key: ['uuid', 'name'], loose: ['id'], fields: { name: '名字' } },
  { name: 'phomes', what: 'PHome', unique: true, fields: { name: '名称', note: '备注' } },
  { name: 'zones', what: '区域', unique: true, fields: { name: '名称', phome_id: 'PHome', faction_id: '徽标派系', guide: '说明' } },
  { name: 'machines', what: '机器', fields: { name: '名称', items: '产出', phome_id: 'PHome', zone_id: '区域', status: '状态', guide: '使用说明', builder: '建造者' } },
  { name: 'notices', what: '公告', fields: { title: '标题', day: '日期', body: '正文', link: '链接' } },
  { name: 'pages', what: '页面', fields: { name: '标题', description: '说明', html: '代码', data: '数据', online: '状态', blocked: '站长下架' } },
  { name: 'claims', what: '认领', fields: { status: '状态', reason: '理由' } },
  { name: 'machine_requests', what: '机器申请', fields: { status: '状态', reason: '理由' } },
];
const SETTING_NAMES = {
  title: '标题', subtitle: '副标题', homeUrl: '左上角徽标链接', profileUrl: '官网档案链接', town: '官网小镇名',
  minRows: '最少行数', strategy: '填充方式', seatScale: '席位大小', autoApprove: '认领自动批准',
};
const STATUS = { on: '正常', repair: '维修中', off: '停用', pending: '待审核', approved: '已批准', rejected: '已拒绝', revoked: '已解除', withdrawn: '已取消' };
const WORLDS = { world: '主世界', world_nether: '下界', world_the_end: '末地' };
const VERBS = { add: '新增', remove: '删除', change: '修改', order: '调整顺序' };
const AUTO = { on: '开', off: '关' };

const pick = (row, columns) => Object.fromEntries(columns.map((c) => [c, row[c]]));

export function openJournal({ db, sql, getMeta, setMeta }) {
  db.exec(`CREATE TABLE IF NOT EXISTS changes (
    id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL,
    via TEXT NOT NULL, -- 'console', 'agent', 'account' (a visitor on their own claim) or 'system'
    by_name TEXT, by_key TEXT, note TEXT NOT NULL, summary TEXT NOT NULL, lines TEXT NOT NULL, rows TEXT NOT NULL,
    owner_only INTEGER NOT NULL DEFAULT 0, undoes INTEGER, undone_by INTEGER
  )`);

  /** Map of table -> key -> row, settings being a table of their own. */
  function snapshot() {
    const there = new Set(sql("SELECT name FROM sqlite_master WHERE type = 'table'").all().map((t) => t.name));
    const all = new Map();
    for (const { name, key = ['id'] } of TABLES) {
      // Table names are ours, never anybody's input.
      const rows = there.has(name) ? sql(`SELECT * FROM ${name}`).all() : [];
      all.set(name, new Map(rows.map((row) => [key.map((k) => String(row[k]).toLowerCase()).join('|'), { ...row }])));
    }
    const settings = { ...JSON.parse(getMeta('settings') ?? '{}'), autoApprove: getMeta('autoApprove') === 'off' ? 'off' : 'on' };
    all.set('settings', new Map(Object.entries(settings).map(([key, value]) => [key, { value }])));
    return all;
  }

  function compare(before, after) {
    const rows = [];
    for (const [table, now] of after) {
      const was = before.get(table);
      for (const key of new Set([...was.keys(), ...now.keys()])) {
        const [a, b] = [was.get(key) ?? null, now.get(key) ?? null];
        if (!a || !b) { rows.push({ table, key, before: a, after: b }); continue; }
        const changed = Object.keys(b).filter((c) => a[c] !== b[c]);
        if (changed.length) rows.push({ table, key, before: pick(a, changed), after: pick(b, changed) });
      }
    }
    return rows;
  }

  /* ---- Saying it in words ---- */
  const nameIn = (states, table, id) => { for (const s of states) { const row = s.get(table).get(String(id).toLowerCase()); if (row) return row.name; } return null; };
  const placeOf = (row) => (row?.world ? `${WORLDS[row.world] ?? row.world} ${row.x}, ${row.y}, ${row.z}` : null);
  /** One line for each thing that changed: { verb, what, name, fields: [{ label, from, to }] }. */
  function describe(rows, before, after) {
    const states = [after, before];
    const say = (column, value) => {
      if (value == null || value === '') return null;
      if (column === 'faction_id') return nameIn(states, 'factions', value) ?? String(value);
      if (column === 'phome_id') return nameIn(states, 'phomes', value) ?? String(value);
      if (column === 'zone_id') return nameIn(states, 'zones', value) ?? String(value);
      if (column === 'items') return JSON.parse(value).join('、') || null;
      if (column === 'status') return STATUS[value] ?? value;
      if (column === 'logo') return '图片';
      if (column === 'html' || column === 'data') return `${sql('SELECT length(body) AS n FROM page_bodies WHERE hash = ?').get(value)?.n ?? '？'} 字（版本 ${value.slice(0, 6)}）`;
      if (column === 'online') return value ? '在线' : '已下架';
      if (column === 'blocked') return value ? '是' : null;
      return String(value);
    };
    const title = (table, full) => {
      if (table === 'notices') return full.title;
      if (table === 'claims') return `${full.username} → ${full.name}`;
      if (table === 'machine_requests') return `${full.username} 的“${JSON.parse(full.data).name}”`;
      return full.name;
    };
    const lines = [];
    const moved = new Set(); // factions whose seats shift because somebody came or went
    const shifted = new Map();
    for (const r of rows) {
      if (r.table === 'settings') {
        const show = (v) => (v == null ? null : r.key === 'autoApprove' ? AUTO[v.value] : String(v.value));
        lines.push({ verb: 'change', what: '设置', name: SETTING_NAMES[r.key] ?? r.key, fields: [{ label: '', from: show(r.before), to: show(r.after) }] });
        continue;
      }
      const { what, fields, loose = [] } = TABLES.find((t) => t.name === r.table);
      const [was, now] = [before.get(r.table).get(r.key), after.get(r.table).get(r.key)];
      if (r.before && r.after && Object.keys(r.after).every((c) => loose.includes(c))) {
        if (r.table !== 'former_names') { const at = r.table === 'members' ? now.faction_id : ''; shifted.set(at, (shifted.get(at) ?? 0) + 1); }
        continue;
      }
      if (r.table === 'members' && (!r.before || !r.after || 'faction_id' in r.after)) { moved.add(was?.faction_id).add(now?.faction_id); }
      if (r.table === 'factions' && (!r.before || !r.after)) moved.add('');
      const list = Object.entries(fields).filter(([c]) => (r.before && c in r.before) || (r.after && c in r.after))
        .map(([c, label]) => ({ label, from: say(c, r.before?.[c]), to: say(c, r.after?.[c]) })).filter((f) => f.from !== f.to);
      if (['world', 'x', 'y', 'z'].some((c) => c in (r.after ?? r.before))) {
        const place = { label: '坐标', from: r.before && placeOf(was), to: r.after && placeOf(now) };
        if (place.from !== place.to) list.push(place);
      }
      const verb = !r.before ? 'add' : !r.after ? 'remove' : 'change';
      // Its name stands at the head of the line already.
      lines.push({ verb, what, name: title(r.table, was ?? now), fields: verb === 'change' ? list : list.filter((f) => !['ID', '名称', '标题', '名字'].includes(f.label)) });
    }
    for (const [at, count] of shifted) {
      if (moved.has(at)) continue;
      lines.push(at ? { verb: 'order', what: '席次', name: nameIn(states, 'factions', at), fields: [], count } : { verb: 'order', what: '派系', name: '', fields: [], count });
    }
    return lines;
  }
  function summarise(lines) {
    const groups = Map.groupBy(lines, (l) => `${VERBS[l.verb]}${l.what}`);
    return [...groups].map(([head, list]) => {
      const names = list.map((l) => l.name).filter(Boolean);
      return `${head}${names.length ? ` ${names.slice(0, 3).join('、')}` : ''}${names.length > 3 ? ` 等 ${names.length} 项` : ''}`;
    }).join('；');
  }

  /* ---- Writing rows ---- */
  /** Takes every row from one side to the other, or nothing at all if somebody changed one of them since. */
  function write(rows, from, to) {
    const now = snapshot();
    const clashes = [];
    for (const r of rows) {
      const current = now.get(r.table).get(r.key);
      const table = TABLES.find((t) => t.name === r.table);
      const name = r.table === 'settings' ? SETTING_NAMES[r.key] ?? r.key : (current ?? r[from] ?? r[to]).name ?? (current ?? r[from] ?? r[to]).title ?? (current ?? r[from] ?? r[to]).username;
      const label = `${table?.what ?? '设置'}“${name ?? r.key}”`;
      if (!r[from]) { if (current) clashes.push(`${label}已经有了`); continue; }
      if (!current) { clashes.push(`${label}已经不在了`); continue; }
      if (Object.keys(r[from]).some((c) => !table?.loose?.includes(c) && current[c] !== r[from][c])) clashes.push(`${label}后来又改过`);
    }
    if (clashes.length) fail(`${clashes.slice(0, 5).join('，')}${clashes.length > 5 ? `，等 ${clashes.length} 处` : ''}。没有写入任何改动。`);

    db.exec('PRAGMA defer_foreign_keys = ON'); // until this transaction ends
    const where = ({ key = ['id'] }) => key.map((k) => `${k} = ?`).join(' AND ');
    const keyOf = (r, table) => { const full = now.get(r.table).get(r.key); return (table.key ?? ['id']).map((k) => full[k]); };
    const of = (table) => rows.filter((r) => r.table === table.name);
    // A member has one approved claim at most, so those that end come before the one that takes their place.
    const last = (r) => Number(r[to]?.status === 'approved');
    try {
      // Names are let go of first, so that two things can swap theirs.
      for (const t of TABLES.filter((t) => t.unique)) for (const r of of(t)) if (r[from] && r[to] && 'name' in r[to]) sql(`UPDATE ${t.name} SET name = ? WHERE id = ?`).run(`~${r.key}`, keyOf(r, t)[0]);
      for (const t of TABLES.toReversed()) for (const r of of(t)) if (!r[to]) sql(`DELETE FROM ${t.name} WHERE ${where(t)}`).run(...keyOf(r, t));
      for (const t of TABLES) {
        for (const r of of(t).sort((a, b) => last(a) - last(b))) {
          if (!r[to]) continue;
          const columns = Object.keys(r[to]);
          const values = Object.values(r[to]);
          if (r[from]) sql(`UPDATE ${t.name} SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE ${where(t)}`).run(...values, ...keyOf(r, t));
          else sql(`INSERT INTO ${t.name} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`).run(...values);
        }
      }
    } catch (error) {
      if ((error.errcode & 0xff) !== CONSTRAINT) throw error;
      fail('和后来的改动冲突：有名字或认领已经被占用。没有写入任何改动。');
    }
    if (sql('PRAGMA foreign_key_check').all().length) fail('和后来的改动冲突：用到的派系、PHome 或区域已经不在，或者里面又有了新的内容。没有写入任何改动。');
    const settings = rows.filter((r) => r.table === 'settings');
    if (settings.length) {
      const next = JSON.parse(getMeta('settings'));
      for (const { key, [to]: value } of settings) {
        if (key === 'autoApprove') setMeta('autoApprove', value.value);
        else if (value) next[key] = value.value;
        else delete next[key];
      }
      setMeta('settings', JSON.stringify(next));
    }
  }

  const present = ({ lines, rows, by_name: by, by_key: key, owner_only: ownerOnly, undone_by: undoneBy, ...c }) => ({ ...c, by, ownerOnly: Boolean(ownerOnly), undoneBy });
  const find = (id) => sql('SELECT * FROM changes WHERE id = ?').get(Number(id) || 0);
  return {
    snapshot, compare, describe, write,
    /** `actor`: { via, by, key, note, ownerOnly, undoes }, all but via optional. */
    add(before, actor) {
      const after = snapshot();
      const rows = compare(before, after);
      if (!rows.length) return null;
      const lines = describe(rows, before, after);
      const { via = 'system', by = null, key = null, note = '', ownerOnly = false, undoes = null } = actor ?? {};
      sql('DELETE FROM changes WHERE at < ?').run(Date.now() - KEPT_MS);
      const { lastInsertRowid } = sql('INSERT INTO changes (at, via, by_name, by_key, note, summary, lines, rows, owner_only, undoes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(Date.now(), via, by, key, note, summarise(lines) || '调整顺序', JSON.stringify(lines), JSON.stringify(rows), Number(ownerOnly), undoes);
      return Number(lastInsertRowid);
    },
    list({ before = 0, limit = PAGE } = {}) {
      const found = sql('SELECT * FROM changes WHERE id < ? ORDER BY id DESC LIMIT ?').all(Number(before) || Number.MAX_SAFE_INTEGER, limit + 1);
      return { changes: found.slice(0, limit).map(present), more: found.length > limit };
    },
    get(id) {
      const c = find(id) ?? fail('没有这条记录，它可能已经超过 180 天');
      return { ...present(c), lines: JSON.parse(c.lines) };
    },
    /** What has to be written to take a change back. `mayUndo` sees the whole entry and throws if it may not be. */
    forUndo(id, mayUndo) {
      const c = find(id) ?? fail('没有这条记录，它可能已经超过 180 天');
      if (c.undone_by) fail('这条改动已经撤销过了');
      mayUndo(c);
      return { change: c, rows: JSON.parse(c.rows) };
    },
    settle(change, by) {
      sql('UPDATE changes SET undone_by = ? WHERE id = ?').run(by, change.id);
      // Taking back an undo puts the first change in force again, and it can be undone once more.
      if (change.undoes) sql('UPDATE changes SET undone_by = NULL WHERE id = ?').run(change.undoes);
    },
    summarise,
  };
}
