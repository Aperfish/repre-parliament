import { createApp } from './app.js';

const { PORT = '8096', HOST = '127.0.0.1', DATA_DIR = 'data', NODE_ENV, PUBLIC_URL, HALO_URL, BLOG_URLS = '' } = process.env;
const production = NODE_ENV === 'production';
// Signing in with a blog account stays off until all three addresses are set.
const accounts = { publicUrl: PUBLIC_URL, haloUrl: HALO_URL, blogUrls: BLOG_URLS.split(',').map((u) => u.trim()).filter(Boolean) };
const { server, store, auth, names } = createApp({ dataDir: DATA_DIR, production, secureCookie: production, accounts });

names.start();
server.listen(Number(PORT), HOST, () => {
  console.log(`listening on ${HOST}:${PORT}${auth.isConfigured() ? '' : ' (no console password yet: run node server/set-password.js)'}`);
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    names.stop();
    server.close(() => { store.close(); process.exit(0); });
    server.closeIdleConnections();
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
