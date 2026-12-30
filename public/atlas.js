// The map of the machines: north is up, everything stands where its coordinates say. Behind the pins are sea and land,
// and the outlines, roads and landmarks that players put on the server's own map, which can be opened here in 3D as well.
import { createCoast } from './coast.js';
import { el } from './common.js';
import { WORLDS, mapUrl } from './place.js';

const SVG = 'http://www.w3.org/2000/svg';
const [FAR, NEAR] = [0.0015, 4]; // pixels per block
const CLOSE = 48; // pins nearer to each other than this many pixels are drawn as one
const FLIGHT = 520;
const svg = (tag, attributes = {}, ...children) => {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  node.append(...children);
  return node;
};
const nice = (rough) => { const ten = 10 ** Math.floor(Math.log10(rough)); return ten * [1, 2, 5, 10].find((n) => n * ten >= rough); };
const hits = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/**
 * `all` are the machines and zones there are; which of them have pins is told by show(). `picture` gives what is on the
 * pin of one of them. A zone and the machines in it are one pin until they are far enough apart. With `hrefOf` the map is
 * only looked at: the page scrolls over it, and the pins are links. `room` are the pixels left free around the pins when
 * all are shown: left, top, right, bottom. `from` is what view() said on another map, to begin with.
 */
const HOLD = 760; // ms a view taken over stays: until the one page has turned into the other
export function createAtlas(root, { places, all, picture, onpick, hrefOf, room = () => [85, 95, 85, 95], from = null }) {
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const ground = svg('svg', { class: 'ground', 'aria-hidden': 'true' });
  const water = el('canvas.water', { 'aria-hidden': 'true' });
  const coast = createCoast(water, () => draw());
  const board = el('div.pins');
  const stage = el('div.plan', { tabindex: hrefOf ? null : 0, role: 'group', 'aria-label': hrefOf ? '机器位置图' : '机器位置图，方向键移动，加减号缩放' }, water, ground, board);
  const worlds = el('div.worlds', { role: 'group', 'aria-label': '选择世界' });
  const measure = el('p.measure', { 'aria-hidden': 'true' }, el('i'), el('span'));
  const tool = (text, label, onclick) => el('button', { type: 'button', text, 'aria-label': label, title: label, onclick });
  const tools = el('div.zoom', {}, tool('+', '放大', () => zoom(1.8)), tool('−', '缩小', () => zoom(1 / 1.8)), tool('全部', '显示全部机器', () => fit()));
  const nothing = el('p.nothing', { text: '这个世界里还没有机器。', hidden: true });
  const legend = el('p.legend', {}, el('i.dry'), '陆地', el('i.wet'), '海洋');
  root.append(stage, worlds, nothing, ...(hrefOf ? [] : [legend, measure, tools]));

  let machines = [];
  let world = from?.world ?? 'world';
  let picked = null;
  let view = from && { x: from.x, z: from.z, s: from.s }; // the middle, and pixels per block
  let held = from ? performance.now() + HOLD : 0;
  let flight = 0;
  const pins = new Map(); // by the ids they stand for
  const here = () => machines.filter((m) => m.place.world === world);
  const residents = () => all.filter((m) => m.place.world === world);
  const size = () => [stage.clientWidth, stage.clientHeight];
  const clamp = (s) => Math.min(NEAR, Math.max(FAR, s));

  /* ---- Drawing ---- */
  function backdrop([w, h], at, taken) {
    const step = nice(96 / view.s);
    const [left, top] = [view.x - w / 2 / view.s, view.z - h / 2 / view.s];
    let grid = '';
    const labels = [];
    for (let x = Math.ceil(left / step) * step; x < left + w / view.s; x += step) {
      const [px] = at(x, 0);
      grid += `M${px} 0V${h}`;
      if (px > 150 && px < w - 90) { labels.push(svg('text', { x: px, y: h - 9, class: 'axis', 'text-anchor': 'middle' }, `X ${x}`)); taken.push([px - 34, h - 24, px + 34, h]); }
    }
    for (let z = Math.ceil(top / step) * step; z < top + h / view.s; z += step) {
      const [, py] = at(0, z);
      grid += `M0 ${py}H${w}`;
      if (py > 70 && py < h - 190) { labels.push(svg('text', { x: w - 10, y: py - 5, class: 'axis', 'text-anchor': 'end' }, `Z ${z}`)); taken.push([w - 66, py - 20, w, py]); }
    }
    const drawn = [svg('path', { d: grid, class: 'grid' })];
    for (const { kind, name, points } of places.filter((p) => p.world === world)) {
      const line = points.map(([x, z]) => at(x, z).map((v) => Math.round(v * 10) / 10));
      if (!line.some(([x, y]) => x > -200 && y > -200 && x < w + 200 && y < h + 200)) continue;
      if (kind !== 'landmark') { drawn.push(svg('path', { d: `M${line.join('L')}${kind === 'area' ? 'Z' : ''}`, class: kind })); continue; }
      const [x, y] = line[0];
      const words = [x + 9, y - 9, x + 14 + name.length * 13, y + 9];
      drawn.push(svg('path', { d: `M${x} ${y - 5}l5 5-5 5-5-5z`, class: 'landmark' }));
      if (!taken.some((r) => hits(r, words))) { taken.push(words); drawn.push(svg('text', { x: x + 11, y: y + 4, class: 'landmark-name' }, name)); }
    }
    const shown = new Set(machines);
    for (const m of residents()) if (!shown.has(m)) { const [x, y] = at(m.place.x, m.place.z); drawn.push(svg('path', { d: `M${x - 4} ${y - 4}h8v8h-8z`, class: 'other' })); }
    ground.setAttribute('viewBox', `0 0 ${w} ${h}`);
    ground.replaceChildren(...drawn, ...labels);
    const length = nice(70 / view.s);
    measure.firstChild.style.setProperty('width', `${length * view.s}px`);
    measure.lastChild.textContent = `${length} 格`;
  }
  function gather(at) {
    const groups = [];
    for (const m of here().sort((a, b) => (b.id === picked) - (a.id === picked))) {
      const [x, y] = at(m.place.x, m.place.z);
      const group = groups.find((g) => Math.hypot(g.x - x, g.y - y) < CLOSE);
      if (group) group.members.push(m); else groups.push({ x, y, members: [m] });
    }
    return groups;
  }
  function pinFor({ members }) {
    const key = members.map((m) => m.id).sort().join();
    if (pins.has(key)) return [key, pins.get(key)];
    const [first] = members;
    const one = members.length === 1;
    const own = members.filter((m) => !m.zone);
    const zone = members.find((m) => m.zone && own.every((o) => o.zoneId === m.id));
    const count = own.length || members.length;
    const name = zone?.name ?? (one ? first.name : `${count} 台`);
    const target = hrefOf && (one ? first : zone); // several that only stand close together are first drawn apart
    const node = el(`${target ? 'a' : 'button'}.pin${one ? '' : '.many'}`, { ...(target ? { href: hrefOf(target) } : { type: 'button' }), 'aria-label': one ? first.name : `${zone ? `${zone.name}，` : ''}这里有 ${count} 台：${own.map((m) => m.name).join('、')}`, onclick: !target && (() => (one ? onpick(first.id) : open(members))) },
      el('span.tile', {}, picture(zone ?? own.find((m) => m.items.length) ?? first, one ? 32 : 24), !one && el('b', { text: count })), el('span.name', { text: name }));
    node.dataset.status = one ? first.status ?? 'on' : 'on';
    pins.set(key, node);
    board.append(node);
    return [key, node];
  }
  function draw() {
    const [w, h] = size();
    if (!w || !h) return;
    if (!view) { fit(undefined, true); return; }
    const at = (x, z) => [(x - view.x) * view.s + w / 2, (z - view.z) * view.s + h / 2];
    const groups = gather(at);
    const taken = [];
    const used = new Set();
    for (const g of groups) taken.push([g.x - 24, g.y - 24, g.x + 24, g.y + 24]);
    groups.forEach((g, i) => {
      const [key, node] = pinFor(g);
      used.add(key);
      node.style.setProperty('transform', `translate(${Math.round(g.x)}px, ${Math.round(g.y)}px)`);
      node.classList.toggle('picked', g.members.some((m) => m.id === picked));
      const half = node.lastChild.offsetWidth / 2;
      const name = [g.x - half, g.y + 24, g.x + half, g.y + 46];
      const clear = !taken.some((r, j) => j !== i && hits(r, name));
      node.classList.toggle('mute', !clear && !g.members.some((m) => m.id === picked));
      if (clear) taken.push(name);
    });
    for (const [key, node] of pins) if (!used.has(key)) { node.remove(); pins.delete(key); }
    backdrop([w, h], at, taken);
    legend.hidden = world !== 'world'; // only there is a sea
    if (legend.hidden) coast.clear(); else coast.draw(view, [w, h]);
    nothing.hidden = here().length > 0;
  }

  /* ---- Moving about ---- */
  function fly(to, jump = still.matches) {
    cancelAnimationFrame(flight);
    const target = { ...to, s: clamp(to.s) };
    if (jump || !view) { view = target; draw(); return; }
    const from = view;
    const start = Math.max(performance.now(), held);
    const tick = (now) => {
      if (now < start) { flight = requestAnimationFrame(tick); return; }
      const t = Math.min(1, (now - start) / FLIGHT);
      const e = 1 - (1 - t) ** 3;
      view = { x: from.x + (target.x - from.x) * e, z: from.z + (target.z - from.z) * e, s: from.s * (target.s / from.s) ** e };
      draw();
      if (t < 1) flight = requestAnimationFrame(tick);
    };
    flight = requestAnimationFrame(tick);
  }
  function fit(list = residents(), jump) {
    const [w, h] = size();
    if (!w || !h) return;
    const xs = (list.length ? list : [{ place: { x: 0, z: 0 } }]).map((m) => m.place.x);
    const zs = (list.length ? list : [{ place: { x: 0, z: 0 } }]).map((m) => m.place.z);
    const [a, b, c, d] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
    const least = list.length > 1 ? 40 : 6000; // blocks to be seen around a single one
    const [left, top, right, bottom] = room();
    const s = clamp(Math.min((w - left - right) / Math.max(b - a, least), (h - top - bottom) / Math.max(d - c, least)));
    fly({ x: (a + b) / 2 - (left - right) / 2 / s, z: (c + d) / 2 - (top - bottom) / 2 / s, s }, jump);
  }
  /** Without a point it is the chosen machine that stays where it is, if it is in sight, or else the middle. */
  function zoom(by, point, jump) {
    const [w, h] = size();
    const m = here().find((one) => one.id === picked);
    const spot = m && [(m.place.x - view.x) * view.s + w / 2, (m.place.z - view.z) * view.s + h / 2];
    const [px, py] = point ?? (spot && spot[0] > 0 && spot[1] > 0 && spot[0] < w && spot[1] < h ? spot : [w / 2, h / 2]);
    const s = clamp(view.s * by);
    const [x, z] = [view.x + (px - w / 2) / view.s, view.z + (py - h / 2) / view.s]; // stays under the pointer
    fly({ x: x - (px - w / 2) / s, z: z - (py - h / 2) / s, s }, jump);
  }
  /** Several in one spot: closer until they come apart, or one after another when they really stand together. */
  function open(members) {
    const span = Math.max(...['x', 'z'].map((k) => Math.max(...members.map((m) => m.place[k])) - Math.min(...members.map((m) => m.place[k]))));
    if (span * NEAR > CLOSE) fit(members); else onpick(members[(members.findIndex((m) => m.id === picked) + 1) % members.length].id);
  }
  function handle() {
    const fingers = new Map();
    let spread = 0;
    stage.addEventListener('pointerdown', (e) => {
      if (e.button || e.target.closest('button')) return;
      stage.setPointerCapture(e.pointerId);
      fingers.set(e.pointerId, [e.clientX, e.clientY]);
      spread = 0;
      cancelAnimationFrame(flight);
      stage.classList.add('held');
    });
    stage.addEventListener('pointermove', (e) => {
      const before = fingers.get(e.pointerId);
      if (!before || !view) return;
      const now = [e.clientX, e.clientY];
      fingers.set(e.pointerId, now);
      view = { ...view, x: view.x - (now[0] - before[0]) / view.s / fingers.size, z: view.z - (now[1] - before[1]) / view.s / fingers.size };
      if (fingers.size === 2) {
        const [a, b] = [...fingers.values()];
        const wide = Math.hypot(a[0] - b[0], a[1] - b[1]);
        const box = stage.getBoundingClientRect();
        if (spread) zoom(wide / spread, [(a[0] + b[0]) / 2 - box.left, (a[1] + b[1]) / 2 - box.top], true);
        spread = wide;
      }
      draw();
    });
    for (const type of ['pointerup', 'pointercancel']) stage.addEventListener(type, (e) => { fingers.delete(e.pointerId); spread = 0; if (!fingers.size) stage.classList.remove('held'); });
    const inside = (e) => { const box = stage.getBoundingClientRect(); return [e.clientX - box.left, e.clientY - box.top]; };
    stage.addEventListener('wheel', (e) => { e.preventDefault(); if (view) zoom(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0018)), inside(e), true); }, { passive: false });
    stage.addEventListener('dblclick', (e) => { if (!e.target.closest('button')) zoom(2, inside(e)); });
    stage.addEventListener('keydown', (e) => {
      if (e.target !== stage || e.ctrlKey || e.metaKey || e.altKey) return;
      const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (step) fly({ ...view, x: view.x + step[0] * 90 / view.s, z: view.z + step[1] * 90 / view.s });
      else if (e.key === '+' || e.key === '=') zoom(1.8);
      else if (e.key === '-') zoom(1 / 1.8);
      else return;
      e.preventDefault();
    });
  }
  if (!hrefOf) handle();
  new ResizeObserver(() => { if (hrefOf && view) fit(undefined, true); else draw(); }).observe(stage);

  /* ---- The three worlds ---- */
  function drawWorlds() {
    worlds.replaceChildren(...Object.entries(WORLDS).map(([key, name]) => {
      const count = machines.filter((m) => m.place.world === key).length;
      return el('button', { type: 'button', 'aria-pressed': String(key === world), onclick: () => visit(key) }, name, el('b', { text: count }));
    }));
  }
  function visit(next) {
    if (next === world) { fit(); return; }
    world = next;
    view = null;
    drawWorlds();
    draw();
    if (!still.matches) stage.animate({ opacity: [0.15, 1] }, { duration: 280, easing: 'ease-out' });
  }

  /* ---- The server's own map ---- */
  let scene = null;
  function leave() { scene?.remove(); scene = null; root.classList.remove('deep'); }
  function dive(machine) {
    leave();
    const url = mapUrl(machine.place);
    scene = el('div.scene', {},
      el('div.scene-head', {}, el('strong', { text: machine.name }), el('a', { href: url, target: '_blank', rel: 'noopener', text: '新窗口打开' }), el('button', { type: 'button', text: '返回平面图', onclick: leave })),
      el('p', { text: '正在载入官网的 3D 地图，第一次要等几秒。' }),
      el('iframe', { src: url, title: `${machine.name}在官网 3D 地图上的位置`, allow: 'fullscreen', referrerpolicy: 'no-referrer' }));
    root.classList.add('deep');
    root.append(scene);
    scene.querySelector('button').focus({ preventScroll: true });
  }

  return {
    /** Gives these machines pins, the others only a dot. The view stays unless one of them would be out of sight. */
    show(list, where = world) {
      machines = list;
      if (where !== world) { visit(where); return; }
      drawWorlds();
      if (!here().length && list.length) { visit(Object.keys(WORLDS).map((k) => [list.filter((m) => m.place.world === k).length, k]).sort(([a], [b]) => b - a)[0][1]); return; }
      const [w, h] = size();
      if (view && here().some((m) => Math.abs(m.place.x - view.x) * view.s > w / 2 || Math.abs(m.place.z - view.z) * view.s > h / 2)) fit(); else draw();
    },
    pick(id) {
      picked = id;
      const m = machines.find((one) => one.id === id);
      if (!m) { draw(); return; }
      if (scene) dive(m);
      if (m.place.world !== world) visit(m.place.world);
      if (!view) return;
      const inside = m.zone ? here().filter((o) => o.zoneId === id) : [];
      if (inside.length) { fit([m, ...inside]); return; }
      const [w, h] = size();
      const [x, y] = [(m.place.x - view.x) * view.s + w / 2, (m.place.z - view.z) * view.s + h / 2];
      const next = Math.min(...here().filter((o) => o !== m).map((o) => Math.hypot(o.place.x - m.place.x, o.place.z - m.place.z)).filter((d) => d * NEAR > CLOSE), Infinity);
      const s = Math.max(view.s, next < Infinity ? (CLOSE * 1.25) / next : 0);
      if (s > view.s || x < 60 || y < 80 || x > w - 60 || y > h - 80) fly({ x: m.place.x, z: m.place.z, s }); else draw();
    },
    view: () => view && { world, ...view },
    /** The same as beginning with `from`, for a map that is already there. */
    take({ world: where, x, z, s }) {
      cancelAnimationFrame(flight);
      world = where;
      view = { x, z, s };
      held = performance.now() + HOLD;
      drawWorlds();
      draw();
    },
    dive,
  };
}
