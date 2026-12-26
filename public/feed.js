/** The official site's town page and update log and the blog's posts, as the server last saw them. Parts it could not get are null. */
export const feed = fetch('/api/feed').then((res) => (res.ok ? res.json() : {})).catch(() => ({}));
