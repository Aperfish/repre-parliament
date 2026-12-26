/*
 * Hemicycle seat geometry.
 *
 * Port of parliamentarch's geometry module (the library behind
 * https://parliamentdiagram.toolforge.org/archinputform), so that the seats
 * land exactly where that tool puts them.
 * https://github.com/Gouvernathor/parliamentarch
 * Copyright (c) Gouvernathor, BSD-3-Clause. See LICENSE-parliamentarch.txt.
 */

export const FILL_STRATEGIES = ['default', 'empty_inner', 'outer_priority'];

const rowThickness = (nrows) => 1 / (4 * nrows - 2);
const rowRadius = (r, thickness) => 0.5 + 2 * r * thickness;
const sum = (list) => list.reduce((a, b) => a + b, 0);

/** Python's round(): halves go to the even neighbour. */
function roundHalfEven(x) {
  const floor = Math.floor(x);
  const diff = x - floor;
  if (diff !== 0.5) return Math.round(x);
  return floor % 2 === 0 ? floor : floor + 1;
}

/** Most seats each row can hold, from the inner row to the outer one. */
export function maxSeatsPerRow(nrows) {
  const t = rowThickness(nrows);
  return Array.from({ length: nrows }, (_, r) => Math.trunc((Math.PI * rowRadius(r, t)) / (2 * t)));
}

export function minRowsFor(nseats) {
  let n = 1;
  while (sum(maxSeatsPerRow(n)) < nseats) n += 1;
  return n;
}

/**
 * Seat centres ordered from the left end of the hemicycle to the right end.
 * The canvas is 2 wide and 1 high, y pointing up; `angle` is in radians,
 * PI on the far left and 0 on the far right.
 */
export function layoutSeats(nseats, { minRows = 0, strategy = 'default' } = {}) {
  if (nseats <= 0) return { seats: [], nrows: 0, thickness: 0 };
  const nrows = Math.max(minRows, minRowsFor(nseats));
  const t = rowThickness(nrows);
  const maxed = maxSeatsPerRow(nrows);

  let startRow = 0;
  let ratio = nseats / sum(maxed);
  let startRowSeats = 0;
  if (strategy === 'empty_inner') {
    const rows = [...maxed];
    while (sum(rows.slice(1)) >= nseats) rows.shift();
    startRow = nrows - rows.length;
    ratio = nseats / sum(rows);
  } else if (strategy === 'outer_priority') {
    const rows = [...maxed];
    while (sum(rows) > nseats) rows.shift();
    startRow = nrows - rows.length - 1; // -1 when every row is exactly full
    startRowSeats = nseats - sum(rows);
  }

  const seats = [];
  for (let r = Math.max(0, startRow); r < nrows; r += 1) {
    let n;
    if (r === nrows - 1) n = nseats - seats.length;
    else if (strategy === 'outer_priority') n = r === startRow ? startRowSeats : maxed[r];
    else n = roundHalfEven(ratio * maxed[r]);

    const radius = rowRadius(r, t);
    if (n === 1) {
      seats.push({ x: 1, y: radius, angle: Math.PI / 2, row: r });
      continue;
    }
    const margin = Math.asin(t / radius);
    const step = (Math.PI - 2 * margin) / (n - 1);
    for (let s = 0; s < n; s += 1) {
      const angle = margin + s * step;
      seats.push({ x: 1 + radius * Math.cos(angle), y: radius * Math.sin(angle), angle, row: r });
    }
  }

  // Leftmost seat first, which is the order factions are seated in.
  const order = seats.map((seat, i) => [seat, i]).sort((a, b) => b[0].angle - a[0].angle || a[1] - b[1]);
  return { seats: order.map(([seat]) => seat), nrows, thickness: t };
}

/** Pair every member with a seat; factions fill the house from left to right. */
export function assignSeats(factions, options) {
  const queue = factions.flatMap((faction) => faction.members.map((member) => ({ faction, member })));
  const layout = layoutSeats(queue.length, options);
  return { ...layout, seats: layout.seats.map((seat, i) => ({ ...seat, ...queue[i] })) };
}

/** Standalone SVG in the same shape the Wikimedia tool produces. */
export function toSvg(factions, { seatScale = 0.8, ...options } = {}) {
  const width = 360;
  const margin = 5;
  const unit = (width - 2 * margin) / 2;
  const { seats, thickness } = assignSeats(factions, options);
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const r = (thickness * unit * seatScale).toFixed(2);
  const groups = factions.map((f) => {
    const circles = seats
      .filter((s) => s.faction.id === f.id)
      .map((s) => `    <circle cx="${(margin + s.x * unit).toFixed(2)}" cy="${(margin + (1 - s.y) * unit).toFixed(2)}" r="${r}"><title>${esc(s.member.name)}</title></circle>`)
      .join('\n');
    return `  <g fill="${esc(f.color)}">\n    <title>${esc(f.name)}</title>\n${circles}\n  </g>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${unit + 2 * margin}" width="${width}" height="${unit + 2 * margin}">
  <text x="${width / 2}" y="${unit}" font-size="36" font-weight="bold" text-anchor="middle" font-family="sans-serif">${seats.length}</text>
${groups.join('\n')}
</svg>
`;
}
