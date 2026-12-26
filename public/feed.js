/**
 * The official site's town page and update log, the members' posts in its community, and the blog's two policies, as the
 * server last saw them. Parts it could not get are null.
 */
export const feed = fetch('/api/feed').then((res) => (res.ok ? res.json() : {})).catch(() => ({}));
