// Player lookups: Mojang for name -> UUID, the TSL site for head icons.
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; repre-parliament)' };
const FRESH_MS = 24 * 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/** Map of lower-cased name -> { name, uuid }. Never throws: unknown or offline names are simply absent. */
export async function lookupPlayers(names, { fetch = globalThis.fetch, timeout = 6000 } = {}) {
  const wanted = names.filter((n) => /^\w{1,16}$/.test(n));
  const batches = [];
  for (let i = 0; i < wanted.length; i += 10) batches.push(wanted.slice(i, i + 10));
  const found = new Map();
  await Promise.all(batches.map(async (batch) => {
    try {
      const res = await fetch('https://api.mojang.com/profiles/minecraft', {
        method: 'POST',
        headers: { ...HEADERS, 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
        signal: AbortSignal.timeout(timeout),
      });
      if (!res.ok) return;
      for (const p of await res.json()) found.set(p.name.toLowerCase(), { name: p.name, uuid: p.id });
    } catch { /* offline: the member is still added, just without a head icon */ }
  }));
  return found;
}

export function createAvatars(dir, { fetch = globalThis.fetch } = {}) {
  const failedAt = new Map();
  const pending = new Map();

  const download = async (uuid, file) => {
    const dashed = uuid.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    const res = await fetch(`https://zenoxs.cn/api/avatar/${dashed}`, { headers: HEADERS, signal: AbortSignal.timeout(6000) });
    const body = Buffer.from(await res.arrayBuffer());
    if (!res.ok || body.length > 200_000 || !body.subarray(0, 4).equals(PNG)) throw new Error(`avatar ${res.status}`);
    await mkdir(dir, { recursive: true });
    await writeFile(`${file}.tmp`, body);
    await rename(`${file}.tmp`, file);
    return body;
  };

  /** PNG bytes, or null when no icon is available. `uuid` must already be validated. */
  return async function avatar(uuid) {
    const file = join(dir, `${uuid}.png`);
    const age = await stat(file).then((s) => Date.now() - s.mtimeMs, () => Infinity);
    const stale = () => readFile(file).catch(() => null);
    if (age < FRESH_MS || Date.now() - (failedAt.get(uuid) ?? 0) < RETRY_MS) return stale();
    if (!pending.has(uuid)) {
      pending.set(uuid, download(uuid, file)
        .then((body) => { failedAt.delete(uuid); return body; }, () => { failedAt.set(uuid, Date.now()); return stale(); })
        .finally(() => pending.delete(uuid)));
    }
    return pending.get(uuid);
  };
}
