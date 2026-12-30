// Places in the game's three worlds: reading them from whatever people paste, and saying how to get from one to another.
export const WORLDS = { world: '主世界', world_nether: '下界', world_the_end: '末地' };
const MAP = 'https://map.zenoxs.cn/';
const NAMED = [
  ['world_the_end', /world_the_end|the_end\b|末地/i], ['world_nether', /world_nether|the_nether\b|下界|地狱/i], ['world', /overworld|\bworld\b|主世界/i],
];

/**
 * { world?, x, y, z } out of what F3+C copies, a link to the server's map, the text of a /phome entry, or three numbers.
 * Null when there are not exactly the three coordinates to be found.
 */
export function readPlace(input) {
  const s = String(input ?? '').trim();
  const world = NAMED.find(([, pattern]) => pattern.test(s))?.[0];
  const found = (values) => {
    const [x, y, z] = values.map((v) => Math.floor(Number(v)));
    return [x, y, z].every(Number.isFinite) ? { ...(world && { world }), x, y, z } : null;
  };
  const number = '(-?\\d+(?:\\.\\d+)?)';
  const teleport = s.match(new RegExp(`\\btp\\s+\\S+\\s+${number}\\s+${number}\\s+${number}`, 'i'));
  if (teleport) return found(teleport.slice(1));
  const named = ['x', 'y', 'z'].map((axis) => s.match(new RegExp(`(?:^|[^a-z])${axis}\\s*[=:：]?\\s*${number}`, 'i'))?.[1]);
  if (named.every((v) => v !== undefined)) return found(named);
  const numbers = s.match(/-?\d+(?:\.\d+)?/g) ?? [];
  return numbers.length === 3 ? found(numbers) : null;
}

export const written = ({ x, y, z }) => `${x} ${y} ${z}`;
export const mapUrl = ({ world, x, y, z }) => `${MAP}?${new URLSearchParams({ world, x, y, z })}`;

const POINTS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
const NEAR = 6;
/** From one place to another in the same world: { turn } clockwise from north, { text } to read. Null across worlds. */
export function way(from, to) {
  if (!from || !to || from.world !== to.world) return null;
  const [dx, dy, dz] = [to.x - from.x, to.y - from.y, to.z - from.z];
  const far = Math.round(Math.hypot(dx, dz));
  const turn = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
  const climb = Math.abs(dy) < 4 ? '' : `${dy > 0 ? '往上' : '往下'} ${Math.abs(dy)} 格`;
  if (far <= NEAR) return { turn: null, text: climb };
  return { turn, text: [`往${POINTS[Math.round(turn / 45) % 8]}走 ${far} 格`, climb].filter(Boolean).join('，再') };
}
/** Where a machine stands: its own place, or else the teleport's. */
export const placeOf = (machine, phome) => machine.place ?? phome?.place ?? null;
