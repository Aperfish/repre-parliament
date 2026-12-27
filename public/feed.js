/**
 * The official site's town page and update log, the members' posts in its community, and the blog's two policies, as the
 * server last saw them. Parts it could not get are null.
 */
export const feed = fetch('/api/feed').then((res) => (res.ok ? res.json() : {})).catch(() => ({}));

/** The same after the server has read the news again, with the notices, and in `stale` the parts it could not renew. */
export async function refreshFeed() {
  const res = await fetch('/api/feed', { method: 'POST', signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`status ${res.status}`);
  return res.json();
}
