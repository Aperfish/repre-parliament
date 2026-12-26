// Draws the hemicycle into an <svg>. Used by the public page and as the console's preview.
import { edgeOf, faceUrl, profileUrl, readable } from './common.js';
import { assignSeats } from './hemicycle.js';

const NS = 'http://www.w3.org/2000/svg';
const U = 1000; // drawing units per hemicycle radius
const VIEW = { x: -36, y: -20, width: 2072, height: 1050 };
const LABEL = 17; // usual size of the names, in drawing units
const LEGIBLE = 8.6; // smallest size a name is ever shown at, in CSS pixels
const svg = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
  node.append(...children);
  return node;
};

const ruler = document.createElement('canvas').getContext('2d');
const textWidth = (s, size) => { ruler.font = `400 ${size}px Oxanium, sans-serif`; return ruler.measureText(s).width; };

/** One line if it fits, otherwise two, broken where the ID itself has a seam. */
function labelLines(name, max, size) {
  if (textWidth(name, size) <= max) return [name];
  let best;
  for (let i = 2; i <= name.length - 2; i += 1) {
    const [a, b] = [name.slice(0, i), name.slice(i)];
    const seam = /_$/.test(a) || (/[a-z\d]$/.test(a) && /^[A-Z]/.test(b)) || (/\D$/.test(a) && /^\d/.test(b));
    const cost = Math.max(textWidth(a, size), textWidth(b, size), max * 0.75) + (seam ? 0 : 26);
    if (!best || cost < best.cost) best = { cost, lines: [a, b] };
  }
  return best?.lines ?? [name];
}

function sectorPath(from, to, inner, outer, cy) {
  const at = (r, a) => `${(U + r * Math.cos(a)).toFixed(1)} ${(cy - r * Math.sin(a)).toFixed(1)}`;
  const large = from - to > Math.PI ? 1 : 0;
  return `M${at(outer, from)}A${outer} ${outer} 0 ${large} 1 ${at(outer, to)}L${at(inner, to)}A${inner} ${inner} 0 ${large} 0 ${at(inner, from)}Z`;
}

/** CSS pixels per drawing unit when the drawing is shown in `node`. */
export const pixelsPerUnit = (node) => Math.min(node.clientWidth / VIEW.width, node.clientHeight / VIEW.height);

/**
 * `zoom` is the size the drawing will be shown at (see pixelsPerUnit). Names grow a little on small screens to stay
 * legible, and are left out once they no longer fit under the seats; `namesFit` in the result says which it was.
 */
export function drawChamber(root, { settings, factions }, { names = true, faces = false, zoom = 0.55 } = {}) {
  const { seats, nrows, thickness } = assignSeats(factions, settings);
  root.replaceChildren();
  root.setAttribute('viewBox', Object.values(VIEW).join(' '));
  root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  if (!seats.length) return { seats: [], pitch: 0, namesFit: false };

  const pitch = 2 * thickness * U;
  const t = Math.min(thickness * U, 170); // a house of one would otherwise be a single disc filling the hall
  const label = Math.max(LABEL, LEGIBLE / zoom);
  const namesFit = label <= pitch * 0.24 && zoom > 0;
  const named = names && namesFit;
  const inner = U / 2 - t - 16;
  const outer = U + 30;
  const base = U + 16;
  const id = root.id || 'chamber';

  // Backdrop: each faction's share of the ring, bleeding softly into its neighbours, with its emblem pressed into it.
  const blocks = factions.filter((f) => f.members.length).map((faction) => ({ faction, own: seats.filter((s) => s.faction === faction) }));
  blocks.forEach((b, i) => {
    b.from = i === 0 ? Math.PI : blocks[i - 1].to;
    b.to = i === blocks.length - 1 ? 0 : (b.own.at(-1).angle + blocks[i + 1].own[0].angle) / 2;
  });
  const line = 1 / Math.max(zoom, 0.1);
  const defs = svg('defs', {},
    svg('clipPath', { id: `${id}-ring` }, svg('path', { d: sectorPath(Math.PI, 0, inner, outer, base) })),
    svg('clipPath', { id: `${id}-disc` }, svg('circle', { r: t * 0.96 })),
    svg('filter', { id: `${id}-soft`, x: '-20%', y: '-20%', width: '140%', height: '140%' }, svg('feGaussianBlur', { stdDeviation: 34 })),
    svg('filter', { id: `${id}-press`, 'color-interpolation-filters': 'sRGB' }, svg('feFlood', { 'flood-color': '#061016' }), svg('feComposite', { in2: 'SourceAlpha', operator: 'in' })),
    svg('pattern', { id: `${id}-scan`, width: 3 * line, height: 3 * line, patternUnits: 'userSpaceOnUse' }, svg('path', { d: `M0 0h${3 * line}v${line}H0z`, fill: '#000' })));
  const sectors = svg('g');
  const crests = svg('g');
  const backs = new Map();
  const over = 0.04; // overlap, so the blurred seams never show bare ground
  blocks.forEach(({ faction, from, to }, i) => {
    const sector = svg('path', { class: 'sector', d: sectorPath(from + over, to - over, Math.max(0, inner - 90), outer + 90, base), fill: faction.color, filter: `url(#${id}-soft)` });
    const mid = (from + to) / 2;
    const r = (inner + outer) / 2;
    const size = Math.min((outer - inner) * 0.92, Math.max(130, (from - to) * r * 1.15));
    const [x, y] = [U + r * Math.cos(mid), base - r * Math.sin(mid)];
    let crest;
    if (faction.logo) {
      crest = svg('image', { class: 'crest', href: `/logo/${faction.logo}`, width: size, height: size, x: x - size / 2, y: y - size / 2, filter: `url(#${id}-press)` });
    } else {
      const glyph = svg('text', { 'font-family': "'Douyin Sans', sans-serif", 'font-weight': 700, 'font-size': size * 0.46, 'text-anchor': 'middle', 'dominant-baseline': 'central', y: size * 0.02 });
      glyph.textContent = initial(faction);
      defs.append(svg('mask', { id: `${id}-cut-${i}`, maskUnits: 'userSpaceOnUse', x: -size, y: -size, width: 2 * size, height: 2 * size }, svg('rect', { x: -size, y: -size, width: 2 * size, height: 2 * size, fill: '#fff' }), glyph));
      crest = svg('g', { class: 'crest', transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})` },
        svg('circle', { r: size * 0.36, fill: '#061016', mask: `url(#${id}-cut-${i})` }),
        svg('circle', { r: size * 0.43, fill: 'none', stroke: '#061016', 'stroke-width': size * 0.035 }));
    }
    backs.set(faction.id, [sector, crest]);
    sectors.append(sector);
    crests.append(crest);
  });
  const backdrop = svg('g', { 'clip-path': `url(#${id}-ring)`, 'aria-hidden': 'true' }, sectors, crests,
    svg('rect', { class: 'scan', x: -30, y: -20, width: 2060, height: 1040, fill: `url(#${id}-scan)`, opacity: 0.13 }));

  const seal = Math.max(0, inner * 0.88);
  const well = svg('image', { href: '/img/seal.svg', x: U - seal / 2, y: base - seal * 1.01, width: seal, height: seal * (290 / 296), 'aria-hidden': 'true' });

  // Seats: a solid disc, a dark gap and a thin ring. Names take the room the discs give up.
  const room = (pitch - 2 * 0.98 * label - 4) / (2 * 1.06 * t);
  const scale = named ? Math.min(settings.seatScale, 0.62, room) : settings.seatScale;
  root.style.setProperty('--scale', scale.toFixed(3));
  root.style.setProperty('--label', `${label.toFixed(2)}px`);
  const colours = new Map(factions.map((f) => [f, { text: readable(f.color, 10), edge: edgeOf(f.color) }]));
  const nodes = seats.map((seat, i) => {
    const x = seat.x * U;
    const y = (1 - seat.y) * U;
    const { faction, member } = seat;
    const disc = svg('g', { class: 'disc' },
      svg('circle', { class: 'gap', r: t * 1.06, fill: '#061016' }),
      svg('circle', { r: t * (faces ? 0.96 : 0.86), fill: faction.color }));
    if (faces) disc.append(svg('image', { href: faceUrl(member), x: -t, y: -t, width: 2 * t, height: 2 * t, 'clip-path': `url(#${id}-disc)` }));
    disc.append(svg('circle', { class: 'ring', r: t * 1.06, stroke: colours.get(faction).edge, 'vector-effect': 'non-scaling-stroke' }));
    const link = svg('a', {
      class: 'seat', href: profileUrl(settings, member.name), target: '_blank', rel: 'noopener', tabindex: i ? -1 : 0,
      transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})`, 'aria-label': [member.name, faction.name, member.title].filter(Boolean).join('，'),
    }, disc);
    link.style.setProperty('--at', (1 - seat.angle / Math.PI).toFixed(3));
    if (named) {
      const max = pitch * 0.97;
      labelLines(member.name, max, label).forEach((part, n) => {
        const text = svg('text', { y: (t * scale * 1.06 + label * (1.04 + n * 0.98)).toFixed(1), fill: colours.get(faction).text });
        text.textContent = part;
        if (textWidth(part, label) > max) { text.setAttribute('textLength', max.toFixed(0)); text.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
        link.append(text);
      });
    }
    return Object.assign(seat, { node: link, cx: x, cy: y });
  });
  root.append(defs, backdrop, well, ...nodes.map((s) => s.node));
  return { seats: nodes, backs, nrows, pitch, namesFit };
}

/** What stands in for a faction that has no emblem: the first character of its name. */
export const initial = (faction) => [...faction.name][0]?.toUpperCase() ?? '';
