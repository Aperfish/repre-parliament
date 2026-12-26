// Draws the hemicycle into an <svg>. Used by the public page and as the console's preview.
import { faceUrl, profileUrl, readable } from './common.js';
import { assignSeats } from './hemicycle.js';

const NS = 'http://www.w3.org/2000/svg';
const U = 1000; // drawing units per hemicycle radius
const LABEL = 17;
const svg = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) node.setAttribute(k, v);
  node.append(...children);
  return node;
};

const ruler = document.createElement('canvas').getContext('2d');
const textWidth = (s) => { ruler.font = `400 ${LABEL}px Oxanium, sans-serif`; return ruler.measureText(s).width; };

/** One line if it fits, otherwise two, broken where the ID itself has a seam. */
function labelLines(name, max) {
  if (textWidth(name) <= max) return [name];
  let best;
  for (let i = 2; i <= name.length - 2; i += 1) {
    const [a, b] = [name.slice(0, i), name.slice(i)];
    const seam = /_$/.test(a) || (/[a-z\d]$/.test(a) && /^[A-Z]/.test(b)) || (/\D$/.test(a) && /^\d/.test(b));
    const cost = Math.max(textWidth(a), textWidth(b), max * 0.75) + (seam ? 0 : 26);
    if (!best || cost < best.cost) best = { cost, lines: [a, b] };
  }
  return best?.lines ?? [name];
}

function sectorPath(from, to, inner, outer, cy) {
  const at = (r, a) => `${(U + r * Math.cos(a)).toFixed(1)} ${(cy - r * Math.sin(a)).toFixed(1)}`;
  const large = from - to > Math.PI ? 1 : 0;
  return `M${at(outer, from)}A${outer} ${outer} 0 ${large} 1 ${at(outer, to)}L${at(inner, to)}A${inner} ${inner} 0 ${large} 0 ${at(inner, from)}Z`;
}

export function drawChamber(root, { settings, factions }, { names = true, faces = false } = {}) {
  const { seats, nrows, thickness } = assignSeats(factions, settings);
  root.replaceChildren();
  root.setAttribute('viewBox', '-40 -44 2080 1072');
  root.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  if (!seats.length) return { seats: [], pitch: 0 };

  const t = thickness * U;
  const inner = U / 2 - t - 16;
  const outer = U + 30;
  const base = U + 16;
  const id = root.id || 'chamber';

  // Backdrop: each faction's share of the ring, bleeding softly into its neighbours.
  const blocks = factions.filter((f) => f.members.length).map((faction) => ({ faction, own: seats.filter((s) => s.faction === faction) }));
  blocks.forEach((b, i) => {
    b.from = i === 0 ? Math.PI : blocks[i - 1].to;
    b.to = i === blocks.length - 1 ? 0 : (b.own.at(-1).angle + blocks[i + 1].own[0].angle) / 2;
  });
  const defs = svg('defs', {},
    svg('clipPath', { id: `${id}-ring` }, svg('path', { d: sectorPath(Math.PI, 0, inner, outer, base) })),
    svg('clipPath', { id: `${id}-disc` }, svg('circle', { r: t })),
    svg('filter', { id: `${id}-soft`, x: '-20%', y: '-20%', width: '140%', height: '140%' }, svg('feGaussianBlur', { stdDeviation: 34 })));
  const backdrop = svg('g', { 'clip-path': `url(#${id}-ring)`, 'aria-hidden': 'true' });
  const backs = new Map();
  blocks.forEach(({ faction, from, to }, i) => {
    const group = svg('g');
    const over = 0.04; // overlap, so the blurred seams never show bare ground
    group.append(svg('path', { class: 'sector', d: sectorPath(from + over, to - over, inner - 90, outer + 90, base), fill: faction.color, filter: `url(#${id}-soft)` }));
    if (faction.logo) {
      const mid = (from + to) / 2;
      const r = (inner + outer) / 2;
      const size = Math.min((outer - inner) * 0.82, Math.max(130, (from - to) * r * 0.95));
      defs.append(svg('filter', { id: `${id}-tint-${i}`, 'color-interpolation-filters': 'sRGB' }, svg('feFlood', { 'flood-color': faction.color }), svg('feComposite', { in2: 'SourceAlpha', operator: 'in' })));
      group.append(svg('image', {
        class: 'crest', href: `/logo/${faction.logo}`, width: size, height: size, filter: `url(#${id}-tint-${i})`,
        x: U + r * Math.cos(mid) - size / 2, y: base - r * Math.sin(mid) - size / 2,
      }));
    }
    backs.set(faction.id, group);
    backdrop.append(group);
  });

  const seal = 330 * Math.min(1, inner / 440);
  const well = svg('image', { href: '/img/seal.svg', x: U - seal / 2, y: base - seal * 1.05, width: seal, height: seal * (290 / 296), 'aria-hidden': 'true' });

  // Seats
  const scale = names ? Math.min(settings.seatScale, 0.62) : settings.seatScale;
  root.style.setProperty('--scale', scale);
  const colours = new Map(factions.map((f) => [f.id, readable(f.color, 10)]));
  const nodes = seats.map((seat, i) => {
    const x = seat.x * U;
    const y = (1 - seat.y) * U;
    const { faction, member } = seat;
    const disc = svg('g', { class: 'disc' }, svg('circle', { r: t, fill: faction.color }));
    if (faces) disc.append(svg('image', { href: faceUrl(member), x: -t, y: -t, width: 2 * t, height: 2 * t, 'clip-path': `url(#${id}-disc)` }));
    disc.append(svg('circle', { class: 'ring', r: t * 1.09, stroke: faction.color, 'vector-effect': 'non-scaling-stroke' }));
    const link = svg('a', {
      class: 'seat', href: profileUrl(settings, member.name), target: '_blank', rel: 'noopener', tabindex: i ? -1 : 0,
      transform: `translate(${x.toFixed(1)} ${y.toFixed(1)})`, 'aria-label': `${member.name}，${faction.name}`,
    }, disc);
    link.style.setProperty('--at', (1 - seat.angle / Math.PI).toFixed(3));
    if (names) {
      const max = 2 * t * 0.97;
      labelLines(member.name, max).forEach((line, n) => {
        const label = svg('text', { y: (t * scale * 1.09 + LABEL + n * LABEL * 0.98).toFixed(1), fill: colours.get(faction.id) });
        label.textContent = line;
        if (textWidth(line) > max) { label.setAttribute('textLength', max.toFixed(0)); label.setAttribute('lengthAdjust', 'spacingAndGlyphs'); }
        link.append(label);
      });
    }
    return Object.assign(seat, { node: link, cx: x, cy: y });
  });
  root.append(defs, backdrop, well, ...nodes.map((s) => s.node));
  return { seats: nodes, backs, nrows, pitch: 2 * t, labelSize: LABEL };
}
