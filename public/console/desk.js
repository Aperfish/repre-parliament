// What the console knows, and its one way of asking the server.
export const desk = {
  state: null, // everything an editor can change
  me: null, // { owner, name }: whose password this is
  claims: null, // { enabled, auto, pending, approved }
  pages: [], // what the editors' agents put online
  requests: [], // machines sent in by visitors
};
export const total = () => desk.state.factions.reduce((n, f) => n + f.members.length, 0);

let handlers;
/** `onstate` runs after every answer that carries the state, `onsignedout` when the server no longer knows us. */
export const connect = (h) => { handlers = h; };

export async function request(method, path, body) {
  const file = body instanceof Blob;
  let res;
  try {
    res = await fetch(`/api/console/${path}`, {
      method,
      headers: body && !file ? { 'Content-Type': 'application/json' } : {},
      body: file ? body : body && JSON.stringify(body),
    });
  } catch { throw new Error('连不上服务器，请检查网络后重试。'); }
  const data = await res.json().catch(() => ({ error: `服务器返回了意外的内容（${res.status}）` }));
  if (res.status === 401 && path !== 'login' && path !== 'session') handlers.onsignedout();
  if (!res.ok) throw new Error(data.error);
  if (data.state) {
    Object.assign(desk, { state: data.state, me: data.me, claims: data.claims, requests: data.requests, pages: data.pages });
    handlers.onstate();
  }
  return data;
}
