// The map of the machines: north is up, everything stands where its coordinates say. Behind the pins is the land, and
// what players marked on the server's own map, which can be opened here in 3D as well.
import { RULER, drawChart, hits, lengthOf } from './chart.js';
import { el } from './common.js';
import { WORLDS, mapUrl } from './place.js';
import { createSurvey } from './survey.js';
import { COLORS, VOID, WATER } from './terrain-make.js';
import { createTerrain, snap } from './terrain.js';

const [FAR, NEAR] = [0.0026, 4]; // pixels per block
const CLOSE = 46; // pins nearer to each other than this many pixels are drawn as one
// A vertical neighbour also needs room for the stem and the diamond beneath the picture.
const separation = (dx, dz) => Math.hypot(dx, dz * CLOSE / 66);
const FLIGHT = 520;
const [AROUND, SOME, GROWTH] = [20_000, 3, 300]; // blocks that still count as close by, how many of a kind are shown, ms their lines take to grow
const KEYS = {
  world: [[WATER[3], '海洋'], [COLORS.grass, '草地'], [COLORS.forest, '森林'], [COLORS.sand, '沙地'], [COLORS.mesa, '恶地'], [COLORS.snow, '积雪']],
  world_nether: [[COLORS.wastes, '荒地'], [COLORS.crimson, '绯红森林'], [COLORS.warped, '诡异森林'], [COLORS.basalt, '玄武岩'], [COLORS.soul, '灵魂沙']],
  world_the_end: [[COLORS.end, '末地石'], [COLORS.crystal, '水晶峰'], [VOID, '虚空']],
};
const LATIN = { world: 'OVERWORLD', world_nether: 'NETHER', world_the_end: 'THE END' };

/**
 * `all` are the machines and zones there are; which of them have pins is told by show(). `picture` gives what is on the
 * pin of one of them. A zone and the machines in it are one pin until they are far enough apart. With `hrefOf` the map is
 * only looked at: the page scrolls over it, and the pins are links. `room` are the pixels left free around the pins when
 * all are shown: left, top, right, bottom. `from` is what view() said on another map, to begin with.
 */
const HOLD = 760; // ms a view taken over stays: until the one page has turned into the other
export function createAtlas(root, { places, all, picture, onpick, hrefOf, room = ([w, h]) => (h < 540 ? [50, w < 500 ? 126 : 140, 100, 48] : [64, 148, 112, 116]), from = null }) {
  root.dataset.arkTheme = 'endfield';
  root.dataset.arkDepth = 'maximal';
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const land = el('canvas.land', { 'aria-hidden': 'true' });
  const terrain = createTerrain(land, () => draw());
  const survey = createSurvey(() => draw());
  const board = el('div.pins');
  const stage = el('div.plan', { tabindex: hrefOf ? null : 0, role: 'group', 'aria-label': hrefOf ? '机器位置图' : '机器位置图，方向键移动，加减号缩放' }, land, board);
  const worlds = el('div.worlds', { role: 'group', 'aria-label': '选择世界' });
  const measure = el('p.measure', { 'aria-hidden': 'true' }, el('span'), el('i'));
  const tool = (text, label, onclick) => el('button', { type: 'button', text, 'aria-label': label, title: label, onclick });
  const level = el('i', { 'aria-hidden': 'true' });
  const tools = el('div.zoom', {}, el('span', {}, level), tool('+', '放大', () => zoom(1.8)), tool('−', '缩小', () => zoom(1 / 1.8)), tool('全部', '显示全部机器', () => fit()));
  const nothing = el('p.nothing', { text: '这个世界里还没有机器。', hidden: true });
  const legend = el('p.legend');
  const north = el('span.north', { 'aria-label': '北', role: 'img', text: 'N' });
  root.append(stage, worlds, nothing, ...(hrefOf ? [] : [legend, measure, tools, north]));

  let machines = [];
  let world = from?.world ?? 'world';
  let picked = null;
  let aimed = null; // the pin under the pointer, or with the keyboard on it
  let looked = { id: null, since: 0, to: [] }; // the one whose surroundings are shown
  let view = from && { x: from.x, z: from.z, s: from.s }; // the middle, and pixels per block
  let group = from?.group;
  let held = from ? performance.now() + HOLD : 0;
  let flight = 0;
  let rest;
  let scaling = false; // the scale is changing just now
  const pins = new Map(); // by the ids they stand for
  const here = () => machines.filter((m) => m.place.world === world);
  const residents = () => all.filter((m) => m.place.world === world);
  const size = () => [stage.clientWidth, stage.clientHeight];
  const clamp = (s) => Math.min(NEAR, Math.max(FAR, s));

  /* ---- Drawing ---- */
  function gather(at) {
    const groups = [];
    for (const m of here().sort((a, b) => (b.id === picked) - (a.id === picked))) {
      const [x, y] = at(m.place.x, m.place.z);
      const group = groups.find((g) => separation(g.x - x, g.y - y) < CLOSE);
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
    const areas = members.length - own.length;
    const summary = [own.length && `${own.length} 台`, areas && `${areas} 个区域`].filter(Boolean).join('、');
    const name = zone?.name ?? (one ? first.name : summary);
    // A mixed cluster opens the map itself. Pass its real members along with the view.
    const target = one ? first : zone;
    const href = hrefOf && (target ? hrefOf(target) : hrefOf(first).split('#')[0]);
    const makes = one ? (first.zone ? '区域' : first.items.slice(0, 3).join('　')) : members.filter((m) => m !== zone).map((m) => m.name).join('、');
    const node = el(`${href ? 'a' : 'button'}.pin${one ? '' : '.many'}`, { ...(href ? { href } : { type: 'button' }), 'aria-label': one ? first.name : `${zone ? `${zone.name}，` : ''}${summary}：${makes}`, onclick: !href && (() => (one ? onpick(first.id) : open(members))) },
      el('i.spot'), el(zone ? 'span.tile.zone-pin' : 'span.tile', {}, picture(zone ?? own.find((m) => m.items.length) ?? first, one ? 32 : 24), !one && el('b', { text: zone ? count : members.length })), el('span.name', {}, el('strong', { text: name }), makes && el('small', { text: makes })));
    if (href && !target) node.dataset.group = key;
    if (one) {
      const aim = (id) => { if (aimed === id || stage.classList.contains('held')) return; aimed = id; draw(); };
      node.addEventListener('pointerenter', ({ pointerType }) => { if (pointerType === 'mouse') aim(first.id); });
      node.addEventListener('focus', () => { if (node.matches(':focus-visible')) aim(first.id); });
      for (const type of ['pointerleave', 'blur']) node.addEventListener(type, () => { if (aimed === first.id) aim(null); });
    }
    node.dataset.status = one ? first.status ?? 'on' : 'on';
    pins.set(key, node);
    board.append(node);
    return [key, node];
  }
  /** Where the switch between the worlds and the tools lie over the map. */
  let covers = null;
  let lastScale = 0;
  function coveredBy() {
    if (!covers) { const box = stage.getBoundingClientRect(); covers = [worlds, ...(hrefOf ? [] : [tools, measure, legend, north])].map((node) => node.getBoundingClientRect()).filter((r) => r.width).map((r) => [r.left - box.left, r.top - box.top, r.right - box.left, r.bottom - box.top]); }
    return covers;
  }
  /** Of the name, measured once: it is asked for at every step of a movement. */
  let widths = new WeakMap();
  const widthOf = (node) => { if (!widths.has(node)) widths.set(node, node.lastChild.offsetWidth); return widths.get(node); };
  /** The machines and landmarks nearest to one machine. A zone and what stands in it are not neighbours. */
  function around(m) {
    const by = (list) => list.map((one) => ({ ...one, far: Math.round(Math.hypot(one.x - m.place.x, one.z - m.place.z)) })).filter((one) => one.far > 0 && one.far <= AROUND).sort((a, b) => a.far - b.far).slice(0, SOME);
    return [
      ...by(residents().filter((o) => o !== m && o.zoneId !== m.id && m.zoneId !== o.id).map(({ id, name, place: { x, z } }) => ({ id, name, x, z }))),
      ...by(places.filter((p) => p.world === world && p.kind === 'landmark').map(({ name, points: [[x, z]] }) => ({ name, x, z, landmark: true }))),
    ];
  }
  let growing = 0;
  function surroundings(plates) {
    const m = here().find((one) => one.id === aimed) ?? here().find((one) => one.id === picked);
    if (m?.id !== looked.id) looked = { id: m?.id ?? null, since: performance.now(), to: m ? around(m) : [] };
    if (!looked.to.length) return null;
    const now = performance.now();
    if (now < held) { // not while one page turns into the other
      growing ||= setTimeout(() => { growing = 0; draw(); }, held - now);
      return null;
    }
    const t = still.matches ? 1 : Math.min(1, (now - Math.max(looked.since, held)) / GROWTH);
    if (t < 1) growing ||= requestAnimationFrame(() => { growing = 0; draw(); });
    return { from: m.place, to: looked.to.map((one) => ({ ...one, named: plates.has(one.id) })), reach: 1 - (1 - t) ** 3 };
  }
  function draw() {
    const [w, h] = size();
    if (!w || !h) return;
    if (!view) { fit(undefined, true); return; }
    const at = (x, z) => [(x - view.x) * view.s + w / 2, (z - view.z) * view.s + h / 2];
    const groups = gather(at);
    const taken = [];
    const covered = coveredBy();
    const used = new Set();
    const plates = new Set(); // whose names are to be read
    const chosen = (g) => g.members.some((m) => m.id === picked);
    for (const g of groups) taken.push([g.x - 23, g.y - 60, g.x + 23, g.y + 7]);
    // The chosen one gets its name first; then the others, to the right or to the left of their picture.
    for (const g of [...groups].sort((a, b) => chosen(b) - chosen(a))) {
      const i = groups.indexOf(g);
      const [key, node] = pinFor(g);
      used.add(key);
      node.style.setProperty('transform', `translate(${Math.round(g.x)}px, ${Math.round(g.y)}px)`);
      node.classList.toggle('picked', chosen(g));
      const wide = widthOf(node);
      const sides = [[g.x + 23, g.y - 58, g.x + 23 + wide, g.y - 14], [g.x - 23 - wide, g.y - 58, g.x - 23, g.y - 14]];
      const free = (r) => r[1] > 1 && r[3] < h - (hrefOf ? 1 : RULER) && r[0] > 2 && r[2] < w - (hrefOf ? 2 : RULER) && !taken.some((t, j) => j !== i && hits(t, r)) && !covered.some((t) => hits(t, r));
      const side = sides.findIndex(free);
      const left = side === 1 || (side < 0 && g.x > w / 2);
      node.classList.toggle('left', left);
      node.classList.toggle('mute', side < 0 && !chosen(g));
      if (side >= 0 || chosen(g)) { taken.push(sides[left ? 1 : 0]); if (g.members.length === 1) plates.add(g.members[0].id); }
    }
    for (const [key, node] of pins) if (!used.has(key)) { node.remove(); pins.delete(key); }
    const ratio = terrain.draw({ world, ...view }, [w, h], scaling);
    survey(terrain.pen, ratio, [w, h], { world, ...view }, scaling);
    const shown = new Set(machines);
    drawChart(terrain.pen, ratio, [w, h], view, {
      places: places.filter((p) => p.world === world), others: residents().filter((m) => !shown.has(m)).map((m) => m.place),
      picked: here().find((m) => m.id === picked)?.place, rulers: !hrefOf, taken: [...taken, ...covered], near: surroundings(plates),
    });
    if (!hrefOf && lastScale !== view.s) {
      lastScale = view.s;
      const length = lengthOf(110, view.s);
      measure.lastChild.style.setProperty('transform', `scaleX(${length * view.s / 110})`);
      if (measure.firstChild.textContent !== length + ' 格') measure.firstChild.textContent = length + ' 格';
      const fraction = Math.log(clamp(view.s) / FAR) / Math.log(NEAR / FAR);
      level.style.setProperty('transform', `scaleY(${fraction})`);
    }
    const populated = groups.length > 0;
    if (nothing.hidden !== populated) nothing.hidden = populated;
  }

  /* ---- Moving about ---- */
  function fly(to, jump = still.matches) {
    clearTimeout(rest);
    cancelAnimationFrame(flight);
    const target = { ...to, s: snap(clamp(to.s)) };
    if (jump || !view) { scaling = false; view = target; draw(); return; }
    const from = view;
    const start = Math.max(performance.now(), held);
    const tick = (now) => {
      if (now < start) { flight = requestAnimationFrame(tick); return; }
      const t = Math.min(1, (now - start) / FLIGHT);
      const e = 1 - (1 - t) ** 3;
      view = t < 1 ? { x: from.x + (target.x - from.x) * e, z: from.z + (target.z - from.z) * e, s: from.s * (target.s / from.s) ** e } : target;
      scaling = t < 1 && target.s !== from.s;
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
    const [left, top, right, bottom] = room([w, h]);
    const s = clamp(Math.min((w - left - right) / Math.max(b - a, least), (h - top - bottom) / Math.max(d - c, least)));
    fly({ x: (a + b) / 2 - (left - right) / 2 / s, z: (c + d) / 2 - (top - bottom) / 2 / s, s }, jump);
  }
  /** Without a point it is the chosen machine that stays where it is, if it is in sight, or else the middle. */
  function zoom(by, point, jump) {
    const [w, h] = size();
    const m = here().find((one) => one.id === picked);
    const spot = m && [(m.place.x - view.x) * view.s + w / 2, (m.place.z - view.z) * view.s + h / 2];
    const [px, py] = point ?? (spot && spot[0] > 0 && spot[1] > 0 && spot[0] < w && spot[1] < h ? spot : [w / 2, h / 2]);
    const [x, z] = [view.x + (px - w / 2) / view.s, view.z + (py - h / 2) / view.s]; // stays under the pointer
    const about = (s) => ({ x: x - (px - w / 2) / s, z: z - (py - h / 2) / s, s });
    if (!jump) { fly(about(snap(clamp(view.s * by)))); return; }
    cancelAnimationFrame(flight);
    view = about(clamp(view.s * by));
    scaling = true;
    draw();
    clearTimeout(rest);
    // Keep any pan made since the last wheel or pinch event when snapping back to device pixels.
    rest = setTimeout(() => {
      const exact = snap(view.s);
      const shift = 1 / view.s - 1 / exact;
      view = { x: view.x + (px - w / 2) * shift, z: view.z + (py - h / 2) * shift, s: exact };
      scaling = false;
      draw();
    }, 140);
  }
  /** Several in one spot: closer until they come apart, or one after another when they really stand together. */
  function open(members) {
    const span = Math.max(...members.map(({ place }) => separation(place.x - members[0].place.x, place.z - members[0].place.z)));
    if (span * NEAR > CLOSE) fit(members); else onpick(members[(members.findIndex((m) => m.id === picked) + 1) % members.length].id);
  }
  function expand(group) {
    if (!group || hrefOf) return;
    const ids = new Set(group.split(','));
    const members = here().filter((m) => ids.has(m.id));
    if (members.length > 1) fit(members);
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
        const previous = spread;
        spread = wide;
        if (previous) return zoom(wide / previous, [(a[0] + b[0]) / 2 - box.left, (a[1] + b[1]) / 2 - box.top], true);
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
  document.fonts?.ready.then(() => { for (const node of pins.values()) widths.delete(node); covers = null; draw(); }); // names are measured, and numbers written, with the real fonts
  new ResizeObserver(() => { widths = new WeakMap(); covers = null; if (hrefOf && view) fit(undefined, true); else draw(); }).observe(stage);

  /* ---- The three worlds ---- */
  function drawWorlds() {
    covers = null;
    if (!hrefOf) legend.replaceChildren(...(KEYS[world] ?? []).map(([color, text]) => el('span', { vars: { swatch: color }, text })));
    worlds.replaceChildren(...Object.entries(WORLDS).map(([key, name]) => {
      const count = machines.filter((m) => m.place.world === key).length;
      return el('button', { type: 'button', 'aria-pressed': String(key === world), onclick: () => visit(key) }, el('b', { text: count }), el('span', {}, name, el('small', { lang: 'en', 'aria-hidden': 'true', text: LATIN[key] })));
    }));
  }
  function visit(next) {
    if (next === world) { fit(); return; }
    world = next;
    view = null;
    covers = null;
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
    /** Gives these machines pins, the others only a dot. The view stays if they had them already, or if all are in sight. */
    show(list, where = world) {
      const same = view && list.length === machines.length && list.every((m, i) => m === machines[i]);
      machines = list;
      if (where !== world) { visit(where); return; }
      drawWorlds();
      if (!here().length && list.length) { visit(Object.keys(WORLDS).map((k) => [list.filter((m) => m.place.world === k).length, k]).sort(([a], [b]) => b - a)[0][1]); return; }
      const [w, h] = size();
      if (!same && view && here().some((m) => Math.abs(m.place.x - view.x) * view.s > w / 2 || Math.abs(m.place.z - view.z) * view.s > h / 2)) fit(); else draw();
      expand(group);
      group = null;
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
      // Close enough to tell its neighbours apart. What is much further off than the nearest is only pointed to.
      const near = around(m);
      const most = Math.max(400, 8 * Math.min(...near.map((o) => o.far)));
      const seen = near.filter((o) => o.far <= most).map(({ x, z }) => ({ place: { x, z } }));
      if (seen.length) { fit([m, ...seen]); return; }
      const [w, h] = size();
      const [x, y] = [(m.place.x - view.x) * view.s + w / 2, (m.place.z - view.z) * view.s + h / 2];
      const next = Math.min(...here().filter((o) => o !== m).map((o) => separation(o.place.x - m.place.x, o.place.z - m.place.z)).filter((d) => d * NEAR > CLOSE), Infinity);
      const s = Math.max(view.s, next < Infinity ? (CLOSE * 1.15) / next : 0);
      if (s > view.s || x < 60 || y < 80 || x > w - 60 || y > h - 80) fly({ x: m.place.x, z: m.place.z, s }); else draw();
    },
    view: () => view && { world, ...view },
    /** The same as beginning with `from`, for a map that is already there. */
    take({ world: where, x, z, s, group }) {
      clearTimeout(rest);
      scaling = false;
      cancelAnimationFrame(flight);
      world = where;
      view = { x, z, s };
      held = performance.now() + HOLD;
      drawWorlds();
      draw();
      expand(group);
    },
    dive,
  };
}
