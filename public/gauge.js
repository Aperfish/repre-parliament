// The instrument around the half circle, in the same drawing units: each faction's share of the seats, a mark at the
// majority, a needle at the current seat and a frame around it. The half circle itself is drawn by chamber.js.
import { edgeOf } from './common.js';

const NS = 'http://www.w3.org/2000/svg';
const [CX, CY, R] = [1000, 1016, 1044];
const svg = (tag, attrs = {}, ...children) => {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  node.append(...children);
  return node;
};
const at = (r, a) => `${(CX + r * Math.cos(a)).toFixed(1)} ${(CY - r * Math.sin(a)).toFixed(1)}`;
const degrees = (a) => 90 - (a * 180) / Math.PI;

export function drawGauge(root, house, chamber, factions, majority) {
  root.setAttribute('viewBox', '-80 -64 2160 1094');
  const { seats, pitch } = chamber;
  if (!seats.length) { root.replaceChildren(); return null; }

  const between = (n) => (n <= 0 ? Math.PI : n >= seats.length ? 0 : (seats[n - 1].angle + seats[n].angle) / 2);
  const parts = [svg('path', { class: 'rail', d: `M${at(R + 12, Math.PI)}A${R + 12} ${R + 12} 0 0 1 ${at(R + 12, 0)}`, pathLength: 1 })];
  let n = 0;
  for (const faction of factions.filter((f) => f.members.length)) {
    const [from, to] = [between(n) - (n ? 0.004 : 0), between(n + faction.members.length) + (n + faction.members.length < seats.length ? 0.004 : 0)];
    parts.push(svg('path', { class: 'share', 'data-faction': faction.id, d: `M${at(R, from)}A${R} ${R} 0 0 1 ${at(R, to)}`, stroke: edgeOf(faction.color), pathLength: 1 }));
    parts.at(-1).style.setProperty('--at', (1 - from / Math.PI).toFixed(3));
    n += faction.members.length;
  }
  const ticks = [];
  for (let i = 10; i < seats.length; i += 10) ticks.push(`M${at(R + 12, between(i))}L${at(R + 22, between(i))}`);
  parts.push(svg('path', { class: 'ticks', d: ticks.join('') }));
  // The seat that makes the majority sits right at the top, or just right of it when the total is even.
  const middle = seats.length % 2 ? seats[majority - 1].angle : between(majority - 1);
  const text = svg('text', { x: CX, y: CY - R - 30, 'text-anchor': 'middle' });
  text.textContent = `过半 ${majority}`;
  const half = svg('g', { class: 'half' }, svg('path', { d: `M${CX} ${CY - R - 24}V${CY - R + 8}` }), text);
  half.style.transform = `rotate(${degrees(middle).toFixed(2)}deg)`;
  if (seats.length > 1) parts.push(half);

  const needle = svg('g', { class: 'needle' }, svg('path', { d: `M${CX} ${CY - R - 4}l-13 -24h26z` }));
  const radius = Math.min(pitch / 2, 170) * 1.06 * Number(house.style.getPropertyValue('--scale')) + 9;
  const arm = radius * 0.5;
  const corner = (x, y) => `M${x * radius} ${y * (radius - arm)}V${y * radius}H${x * (radius - arm)}`;
  // Keep the moving corners behind every seat and its name, above the sectors.
  const frame = svg('path', { class: 'frame', 'aria-hidden': 'true', d: corner(-1, -1) + corner(1, -1) + corner(1, 1) + corner(-1, 1) });
  seats[0].node.before(frame);
  root.replaceChildren(...parts, needle);

  return {
    /** Moves the needle and the frame to a seat, or puts them away. */
    point(seat) {
      needle.classList.toggle('pointing', Boolean(seat));
      frame.classList.toggle('pointing', Boolean(seat));
      if (!seat) return;
      const turn = degrees(Math.atan2(CY - seat.cy, seat.cx - CX));
      needle.style.transform = `rotate(${turn.toFixed(2)}deg)`;
      frame.style.transform = `translate(${seat.cx.toFixed(1)}px, ${seat.cy.toFixed(1)}px)`;
      half.classList.toggle('covered', Math.abs(turn) < 5);
    },
  };
}
