// Follows renames: asks Mojang once a day which name each member's account has now.
// Mojang is also where NameMC gets the current name from; NameMC itself does not allow programs in.
import { setTimeout as sleep } from 'node:timers/promises';
import { InputError } from './store.js';

const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; repre-parliament)' };
const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;
const MAX_PASSES = 6;
const RENAMES_KEPT = 30;
const dashed = (uuid) => uuid.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');

const SOURCES = [
  (uuid) => `https://api.minecraftservices.com/minecraft/profile/lookup/${uuid}`,
  (uuid) => `https://sessionserver.mojang.com/session/minecraft/profile/${uuid}`,
];

/**
 * The account's current name. Never throws; `status` is
 * 'ok' (with `name`), 'missing' (every address says there is no such account),
 * 'limited' (with `wait` in ms) or 'failed'.
 */
export async function lookupName(uuid, { fetch = globalThis.fetch, timeout = 6000, signal } = {}) {
  let missing = 0;
  for (const source of SOURCES) {
    try {
      const limit = AbortSignal.timeout(timeout);
      const res = await fetch(source(uuid), { headers: HEADERS, signal: signal ? AbortSignal.any([signal, limit]) : limit });
      if (res.status === 429) return { status: 'limited', wait: (Number(res.headers.get('retry-after')) || 0) * 1000 };
      if (res.status === 404 || res.status === 204) missing += 1;
      if (res.status !== 200) continue;
      const profile = await res.json();
      // Anything but a well-formed answer about this very account counts as no answer.
      const { id, name } = profile ?? {};
      if (String(id).replace(/-/g, '').toLowerCase() === uuid && typeof name === 'string' && /^\w{1,16}$/.test(name)) return { status: 'ok', name };
    } catch { /* timeout, network or not JSON: try the other address */ }
    if (signal?.aborted) break;
  }
  return { status: missing === SOURCES.length ? 'missing' : 'failed' };
}

/** The server restarts daily, so whether to check rests on the stored report, not on a timer. */
export function isDue(report, now) {
  if (!report) return true;
  const next = report.retryAt ?? report.checkedAt + DAY;
  return now >= next || next - now > DAY; // the latter only after the clock was wrong
}

export function createNameTracker(store, { fetch = globalThis.fetch, now = Date.now, gap = 1000, timeout } = {}) {
  let running = null; // { done, total }
  let holdUntil = 0;
  let timer = null;
  const stopping = new AbortController();
  const { signal } = stopping;
  const members = () => store.state().factions.flatMap((f) => f.members);

  /** One pass over the accounts that still need an answer. What stays open is retried later by `tick`. */
  const pass = async () => {
    const last = store.getNameReport();
    const resuming = last?.pending.length > 0;
    const startedAt = resuming ? last.startedAt : now();
    const uuids = [...new Set(members().map((m) => m.uuid).filter(Boolean))];
    const todo = resuming ? uuids.filter((uuid) => last.pending.includes(uuid)) : uuids;
    running = { done: uuids.length - todo.length, total: uuids.length };

    const current = new Map();
    const missing = new Set(resuming ? last.missing : []);
    let reason = null;
    let wait = 0;
    let failures = 0;
    for (const [i, uuid] of todo.entries()) {
      if (i) await sleep(gap, null, { signal });
      const answer = await lookupName(uuid, { fetch, timeout, signal });
      if (signal.aborted) return;
      if (answer.status === 'limited') { reason = 'limited'; wait = answer.wait; break; }
      failures = answer.status === 'failed' ? failures + 1 : 0;
      if (failures) reason = 'offline';
      if (failures === 3) break; // Mojang is out of reach; the rest would only time out too
      if (answer.status === 'ok') current.set(uuid, answer.name);
      if (answer.status === 'missing') missing.add(uuid);
      running.done += 1;
    }

    const { renamed, blocked } = store.renameMembers(current);
    const open = todo.filter((uuid) => !current.has(uuid) && !missing.has(uuid));
    const passes = (resuming ? last.passes : 0) + 1;
    const again = open.length > 0 && passes < MAX_PASSES;
    // Whoever holds a wanted name may be about to give it up: then both are settled in the next pass.
    const waiting = again ? blocked.filter((b) => open.includes(b.holder.uuid)) : [];
    const conflicts = blocked.filter((b) => !waiting.includes(b)).map((b) => ({ id: b.id, uuid: b.uuid, from: b.from, to: b.to, holderId: b.holder.id }));
    const at = now();
    store.setNameReport({
      startedAt,
      checkedAt: at,
      total: uuids.length,
      passes,
      reason: open.length ? reason : null,
      retryAt: again ? at + Math.min(DAY, Math.max(wait, Math.min(60, 10 * 2 ** (passes - 1)) * MINUTE)) : null,
      pending: again ? [...open, ...waiting.map((b) => b.uuid)] : [],
      failed: open,
      missing: [...missing],
      conflicts: [...(resuming ? last.conflicts.filter((c) => !todo.includes(c.uuid)) : []), ...conflicts],
      renames: [...renamed.map((r) => ({ id: r.id, from: r.from, to: r.to, at })), ...(last?.renames ?? [])].slice(0, RENAMES_KEPT),
    });
  };

  let current = Promise.resolve();
  /** Starts a check unless one is running; resolves when it is over. Never rejects. */
  const check = () => {
    if (!running) {
      running = { done: 0, total: 0 };
      current = pass()
        .catch((error) => {
          if (signal.aborted) return;
          holdUntil = now() + 60 * MINUTE; // a bug here must not turn into a request every few minutes
          console.error(new Date().toISOString(), 'name check', error);
        })
        .finally(() => { running = null; });
    }
    return current;
  };
  const tick = () => (now() >= holdUntil && isDue(store.getNameReport(), now()) ? check() : null);

  return {
    check,
    tick,
    status: () => ({ running, report: store.getNameReport() }),
    async profile(uuid) {
      const id = String(uuid ?? '').replace(/-/g, '').trim().toLowerCase();
      if (!/^[0-9a-f]{32}$/.test(id)) throw new InputError('UUID 应为 32 位十六进制');
      const answer = await lookupName(id, { fetch, timeout });
      if (answer.status === 'missing') throw new InputError('Mojang 没有这个 UUID 的账号，请核对后再试');
      if (answer.status !== 'ok') throw new InputError(answer.status === 'limited' ? 'Mojang 暂时限制了查询，请过几分钟再试' : '暂时连不上 Mojang，请稍后再试');
      return { uuid: id, name: answer.name };
    },
    start() {
      if (timer) return;
      setTimeout(tick, 20_000).unref();
      timer = setInterval(tick, 5 * MINUTE).unref();
    },
    stop() { clearInterval(timer); stopping.abort(); },
  };
}
