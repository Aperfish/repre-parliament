// The town's machines as both pages show them: each tied to its zone and its teleport, with the place where it stands.
import { el, emblem } from './common.js';
import { icon, ITEMS } from './items.js';
import { placeOf } from './place.js';

export function register({ machines, zones: areas, phomes, factions }) {
  const byId = new Map(phomes.map((p) => [p.id, p]));
  const zones = areas.map((z) => ({ ...z, zone: true, phome: byId.get(z.phomeId), place: byId.get(z.phomeId).place, faction: factions.find((f) => f.id === z.factionId) }));
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  return {
    zones,
    machines: machines.map((m) => {
      const zone = zoneById.get(m.zoneId) ?? null;
      const phome = byId.get(m.phomeId) ?? zone?.phome ?? null;
      return { ...m, zone: false, in: zone, phome, place: placeOf(m, phome), own: m.place };
    }),
  };
}
export const picture = (one, size) => (one.zone && one.faction ? el('span.blazon', { vars: { size: `${size}px`, of: one.faction.color } }, emblem(one.faction)) : icon(one.zone ? '' : one.items[0], size));

/** The names of everything these machines make, what most of them make first. */
export function goodsOf(machines) {
  const counts = new Map();
  for (const m of machines) for (const item of m.items) counts.set(item, (counts.get(item) ?? 0) + 1);
  const place = (name) => { const i = ITEMS.findIndex((item) => item.name === name); return i < 0 ? Infinity : i; };
  return [...counts].sort(([a, x], [b, y]) => y - x || place(a) - place(b)).map(([name]) => name);
}
