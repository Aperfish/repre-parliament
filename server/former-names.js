// Names a player used to have. Kept by UUID rather than by member, so they survive
// deleting and restoring a member and importing a file that does not mention them.

const same = (a, b) => a.toLowerCase() === b.toLowerCase();

export function openFormerNames(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS former_names (
      id INTEGER PRIMARY KEY AUTOINCREMENT, uuid TEXT NOT NULL, name TEXT NOT NULL COLLATE NOCASE,
      UNIQUE (uuid, name)
    );
  `);
  const all = db.prepare('SELECT uuid, name FROM former_names ORDER BY id DESC');
  const drop = db.prepare('DELETE FROM former_names WHERE uuid = ? AND name = ?');
  const dropAll = db.prepare('DELETE FROM former_names WHERE uuid = ?');
  const insert = db.prepare('INSERT INTO former_names (uuid, name) VALUES (?, ?)');
  const add = (uuid, name) => { drop.run(uuid, name); insert.run(uuid, name); };

  return {
    /** Adds `formerNames`, newest first, to the members that have any. */
    attach(members) {
      const byUuid = Map.groupBy(all.all(), (row) => row.uuid);
      return members.map((m) => {
        // A player may go back to an old name; it is not a former one while in use.
        const formerNames = (byUuid.get(m.uuid) ?? []).map((row) => row.name).filter((name) => !same(name, m.name));
        return formerNames.length ? { ...m, formerNames } : m;
      });
    },
    /** Notes the old name when the same account, or one only now identified, has a new name. */
    note(before, after) {
      if (after.uuid && (!before.uuid || before.uuid === after.uuid) && !same(before.name, after.name)) add(after.uuid, before.name);
    },
    replace(uuid, names) {
      dropAll.run(uuid);
      names.toReversed().forEach((name) => add(uuid, name));
    },
    remove: (uuid, name) => { drop.run(uuid, name); },
  };
}

/**
 * Decides which members can take the name their account has now. `current` maps UUID -> name.
 * Names must stay unique, so a member waits (`blocked`) while someone who is not being renamed
 * in the same step still holds the new name. Players who swapped names are renamed together.
 */
export function planRenames(members, current) {
  const key = (name) => name.toLowerCase();
  let renamed = members.filter((m) => m.uuid && current.has(m.uuid) && current.get(m.uuid) !== m.name)
    .map((m) => ({ id: m.id, uuid: m.uuid, from: m.name, to: current.get(m.uuid) }));
  const blocked = [];
  for (;;) {
    const moving = new Set(renamed.map((r) => r.id));
    const holders = new Map(members.filter((m) => !moving.has(m.id)).map((m) => [key(m.name), m]));
    const kept = [];
    for (const r of renamed) {
      const holder = holders.get(key(r.to));
      if (holder) blocked.push({ ...r, holder: { id: holder.id, name: holder.name, uuid: holder.uuid } });
      else { kept.push(r); holders.set(key(r.to), { id: r.id, name: r.from, uuid: r.uuid }); }
    }
    if (kept.length === renamed.length) return { renamed, blocked };
    renamed = kept;
  }
}
