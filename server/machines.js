// The town's machines, the zones some of them stand in together, and the shared teleports of the game (/phome) that
// lead to them.
import { randomBytes } from 'node:crypto';
import { fail, integer, knownId, text } from './input.js';

const WORLDS = ['world', 'world_nether', 'world_the_end']; // as the server and its map call them
const STATUS = ['on', 'repair', 'off'];
const EDGE = 30_000_000;
const MAX_MACHINES = 500;
const MAX_PHOMES = 100;
const MAX_ZONES = 50;
const MAX_ITEMS = 12;
// Short, because a link to a machine ends in it.
const newId = () => randomBytes(4).toString('hex');

/** Where something stands, or null. Half a place is a mistake, not a missing one. */
function placeOf(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || !WORLDS.includes(value.world)) fail('请选择坐标在哪个世界');
  return { world: value.world, x: integer(value.x, -EDGE, EDGE, 'X 坐标'), y: integer(value.y, -2048, 2048, 'Y 坐标'), z: integer(value.z, -EDGE, EDGE, 'Z 坐标') };
}
const phomeOf = (p) => ({
  // Typed after /phome, so what people copy along with the command is dropped.
  name: text(String(p.name ?? '').replace(/^\s*\/?phome\s+/i, ''), 'PHome 名称', 40, { required: true }).replace(/\s+/g, ' '),
  // The game shows it in the menu of /phome. With it every machine has a place, if only that of its teleport.
  place: placeOf(p.place) ?? fail('请填写 PHome 的坐标，游戏里输入 /phome 就能看到'), note: text(p.note, '备注', 100),
});
const itemsOf = (value) => {
  const items = [...new Set((Array.isArray(value) ? value : []).map((item) => text(item, '产出', 30)).filter(Boolean))];
  return items.length <= MAX_ITEMS ? items : fail(`产出最多填 ${MAX_ITEMS} 种`);
};

export function openMachines({ db, sql, change }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS phomes (
      id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE,
      world TEXT NOT NULL, x INTEGER NOT NULL, y INTEGER NOT NULL, z INTEGER NOT NULL, note TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS machines (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, items TEXT NOT NULL, -- names of what it makes, as JSON
      phome_id TEXT REFERENCES phomes(id), world TEXT, x INTEGER, y INTEGER, z INTEGER, -- no place of its own: at the phome
      status TEXT NOT NULL, guide TEXT NOT NULL DEFAULT '', builder TEXT NOT NULL DEFAULT ''
    );
    CREATE TABLE IF NOT EXISTS zones (
      id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, phome_id TEXT NOT NULL REFERENCES phomes(id),
      faction_id TEXT, guide TEXT NOT NULL DEFAULT '' -- whose emblem it carries, if that faction is there
    );
  `);
  if (!sql('PRAGMA table_info(machines)').all().some((c) => c.name === 'zone_id')) db.exec('ALTER TABLE machines ADD COLUMN zone_id TEXT REFERENCES zones(id)');
  const placed = ({ world, x, y, z, ...rest }) => ({ ...rest, place: world ? { world, x, y, z } : null });
  const phomes = () => sql('SELECT * FROM phomes ORDER BY rowid').all().map(placed);
  const machines = () => sql('SELECT * FROM machines ORDER BY rowid').all().map(placed)
    .map(({ phome_id: phomeId, zone_id: zoneId, items, ...m }) => ({ ...m, items: JSON.parse(items), phomeId, zoneId }));
  const zones = () => sql('SELECT id, name, phome_id AS phomeId, faction_id AS factionId, guide FROM zones ORDER BY rowid').all().map((z) => ({ ...z }));
  const at = (place) => [place?.world ?? null, place?.x ?? null, place?.y ?? null, place?.z ?? null];

  const requirePhome = (id) => phomes().find((p) => p.id === id) ?? fail('这个 PHome 已不存在，请刷新页面');
  const requireMachine = (id) => machines().find((m) => m.id === id) ?? fail('这台机器已不存在，请刷新页面');
  const requireZone = (id) => zones().find((z) => z.id === id) ?? fail('这个区域已不存在，请刷新页面');
  const freeId = (table, wanted) => { const id = knownId(wanted); return id && !sql(`SELECT 1 FROM ${table} WHERE id = ?`).get(id) ? id : newId(); };

  /** A machine as it may be kept: it needs a teleport or a place, or nobody could find it. In a zone it has the zone's. */
  const machineOf = (m) => {
    const place = placeOf(m.place);
    const zoneId = m.zoneId ? requireZone(String(m.zoneId)).id : null;
    const phomeId = m.phomeId && !zoneId ? requirePhome(String(m.phomeId)).id : null;
    if (!place && !phomeId && !zoneId) fail('请选择 PHome 或填写坐标，至少要有一个');
    return {
      name: text(m.name, '机器名称', 24, { required: true }), items: itemsOf(m.items), phomeId, zoneId, place,
      status: STATUS.includes(m.status ?? 'on') ? m.status ?? 'on' : fail('未知的状态'),
      guide: text(m.guide, '使用说明', 600), builder: text(m.builder, '建造者', 60),
    };
  };
  const zoneOf = (z, id = '') => {
    const name = text(z.name, '区域名称', 24, { required: true });
    if (sql('SELECT 1 FROM zones WHERE name = ? AND id <> ?').get(name, id)) fail(`已经有叫“${name}”的区域`);
    return {
      name, phomeId: requirePhome(String(z.phomeId ?? '')).id, guide: text(z.guide, '区域说明', 600),
      factionId: z.factionId && sql('SELECT 1 FROM factions WHERE id = ?').get(String(z.factionId)) ? String(z.factionId) : null,
    };
  };
  const insertZone = (z, id) => {
    if (sql('SELECT COUNT(*) AS n FROM zones').get().n >= MAX_ZONES) fail(`区域最多 ${MAX_ZONES} 个`);
    sql('INSERT INTO zones (id, name, phome_id, faction_id, guide) VALUES (?, ?, ?, ?, ?)').run(id, z.name, z.phomeId, z.factionId, z.guide);
    return id;
  };
  const insertPhome = (p, id) => {
    if (sql('SELECT COUNT(*) AS n FROM phomes').get().n >= MAX_PHOMES) fail(`PHome 最多 ${MAX_PHOMES} 个`);
    if (sql('SELECT 1 FROM phomes WHERE name = ?').get(p.name)) fail(`已经有叫“${p.name}”的 PHome`);
    sql('INSERT INTO phomes (id, name, world, x, y, z, note) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, p.name, ...at(p.place), p.note);
    return id;
  };
  const insertMachine = (m, id) => {
    if (sql('SELECT COUNT(*) AS n FROM machines').get().n >= MAX_MACHINES) fail(`机器最多 ${MAX_MACHINES} 台`);
    sql('INSERT INTO machines (id, name, items, phome_id, zone_id, world, x, y, z, status, guide, builder) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, m.name, JSON.stringify(m.items), m.phomeId, m.zoneId, ...at(m.place), m.status, m.guide, m.builder);
    return id;
  };

  return {
    listMachines: () => ({ phomes: phomes(), zones: zones(), machines: machines() }),
    checkMachine: machineOf,
    addPhome: (p) => change(() => insertPhome(phomeOf(p), freeId('phomes', p.id))),
    updatePhome: (id, patch) => change(() => {
      const p = phomeOf({ ...requirePhome(id), ...patch });
      if (sql('SELECT 1 FROM phomes WHERE name = ? AND id <> ?').get(p.name, id)) fail(`已经有叫“${p.name}”的 PHome`);
      sql('UPDATE phomes SET name = ?, world = ?, x = ?, y = ?, z = ?, note = ? WHERE id = ?').run(p.name, ...at(p.place), p.note, id);
    }),
    /** Returns what undoes the deletion when it is added again; the same goes for zones and machines. */
    removePhome: (id) => change(() => {
      const p = requirePhome(id);
      const users = [...zones(), ...machines()].filter((m) => m.phomeId === id);
      if (users.length) fail(`“${users[0].name}”${users.length > 1 ? `等 ${users.length} 处` : ''}还在用这个 PHome，请先换一个`);
      sql('DELETE FROM phomes WHERE id = ?').run(id);
      return p;
    }),
    addZone: (z) => change(() => insertZone(zoneOf(z), freeId('zones', z.id))),
    updateZone: (id, patch) => change(() => {
      const z = zoneOf({ ...requireZone(id), ...patch }, id);
      sql('UPDATE zones SET name = ?, phome_id = ?, faction_id = ?, guide = ? WHERE id = ?').run(z.name, z.phomeId, z.factionId, z.guide, id);
    }),
    removeZone: (id) => change(() => {
      const z = requireZone(id);
      const inside = machines().filter((m) => m.zoneId === id).length;
      if (inside) fail(`里面还有 ${inside} 台机器，请先把它们移到别处`);
      sql('DELETE FROM zones WHERE id = ?').run(id);
      return z;
    }),
    addMachine: (m) => change(() => insertMachine(machineOf(m), freeId('machines', m.id))),
    updateMachine: (id, patch) => change(() => {
      const m = machineOf({ ...requireMachine(id), ...patch });
      sql('UPDATE machines SET name = ?, items = ?, phome_id = ?, zone_id = ?, world = ?, x = ?, y = ?, z = ?, status = ?, guide = ?, builder = ? WHERE id = ?')
        .run(m.name, JSON.stringify(m.items), m.phomeId, m.zoneId, ...at(m.place), m.status, m.guide, m.builder, id);
    }),
    removeMachine: (id) => change(() => {
      const m = requireMachine(id);
      sql('DELETE FROM machines WHERE id = ?').run(id);
      return m;
    }),
    /** From an exported file. One from before there were machines leaves them alone. Runs inside the import's transaction. */
    replaceMachines(data) {
      if (!Array.isArray(data.machines) || !Array.isArray(data.phomes)) return;
      db.exec('DELETE FROM machines; DELETE FROM zones; DELETE FROM phomes;');
      for (const p of data.phomes) insertPhome(phomeOf(p ?? {}), freeId('phomes', p?.id));
      for (const z of Array.isArray(data.zones) ? data.zones : []) insertZone(zoneOf(z ?? {}), freeId('zones', z?.id));
      for (const m of data.machines) insertMachine(machineOf(m ?? {}), freeId('machines', m?.id));
    },
  };
}

const PER_DAY = 30; // a zone holds many, and one person may know them all
const KEEP_CLOSED_MS = 90 * 24 * 60 * 60 * 1000;

/** Machines sent in by visitors with a blog account. Nothing of them is public before an editor lets it through. */
export function openRequests(store) {
  const { db, sql, transaction, change, recorded } = store;
  db.exec(`CREATE TABLE IF NOT EXISTS machine_requests (
    id TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES accounts(username) ON DELETE CASCADE, data TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
    reason TEXT NOT NULL DEFAULT '', machine_id TEXT, created_at INTEGER NOT NULL, decided_at INTEGER
  )`);
  const requirePending = (id) => {
    const row = sql('SELECT * FROM machine_requests WHERE id = ?').get(String(id ?? ''));
    return row?.status === 'pending' ? row : fail('这条申请已经处理过了');
  };
  const close = (id, status, { reason = '', machineId = null } = {}) => sql('UPDATE machine_requests SET status = ?, reason = ?, machine_id = ?, decided_at = ? WHERE id = ?').run(status, reason, machineId, Date.now(), id);
  return {
    own: (username) => sql("SELECT * FROM machine_requests WHERE username = ? AND status <> 'withdrawn' ORDER BY created_at DESC, rowid DESC LIMIT 40").all(username)
      .map((r) => ({ id: r.id, status: r.status, reason: r.reason, machineId: r.machine_id, at: r.decided_at ?? r.created_at, name: JSON.parse(r.data).name })),
    submit: (username, data) => transaction(() => {
      if (sql('SELECT COUNT(*) AS n FROM machine_requests WHERE username = ? AND created_at > ?').get(username, Date.now() - 24 * 60 * 60 * 1000).n >= PER_DAY) fail(`一天最多提交 ${PER_DAY} 台机器，请明天再来`);
      sql("DELETE FROM machine_requests WHERE status <> 'pending' AND decided_at < ?").run(Date.now() - KEEP_CLOSED_MS);
      sql("INSERT INTO machine_requests (id, username, data, status, created_at) VALUES (?, ?, ?, 'pending', ?)")
        .run(newId() + newId(), username, JSON.stringify(store.checkMachine({ ...data, status: 'on' })), Date.now());
    }),
    withdraw: (username, id) => transaction(() => {
      if (requirePending(id).username !== username) fail('这条申请已经处理过了');
      close(id, 'withdrawn');
    }),
    forConsole: () => sql("SELECT r.*, display_name, avatar FROM machine_requests r JOIN accounts USING (username) WHERE status = 'pending' ORDER BY created_at, r.rowid").all()
      .map((r) => ({ id: r.id, username: r.username, displayName: r.display_name, avatar: r.avatar, at: r.created_at, machine: JSON.parse(r.data) })),
    /** `machine` is what the editor made of it in the form. */
    approve: (id, machine) => change(() => { requirePending(id); close(id, 'approved', { machineId: store.addMachine({ ...machine, id: undefined }) }); }),
    reject: (id, reason) => recorded(() => { requirePending(id); close(id, 'rejected', { reason: text(reason, '理由', 200) }); }),
  };
}
