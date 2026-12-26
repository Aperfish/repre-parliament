import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { assignSeats, layoutSeats, toSvg } from '../public/hemicycle.js';

const json = (name) => JSON.parse(readFileSync(new URL(name, import.meta.url)));
const close = (a, b, tolerance) => assert.ok(Math.abs(a - b) <= tolerance, `${a} should be within ${tolerance} of ${b}`);

test('71 seats land where the Wikimedia tool put them in the town\'s own diagram', () => {
  const { seats } = layoutSeats(71);
  const expected = json('reference-71.json');
  assert.equal(seats.length, expected.length);
  expected.forEach(([x, y], i) => {
    close(5 + seats[i].x * 175, x, 0.02);
    close(5 + (1 - seats[i].y) * 175 , y, 0.02);
  });
});

test('every size and filling strategy matches the original library', () => {
  for (const c of json('reference-layouts.json')) {
    const { seats } = layoutSeats(c.n, { minRows: c.minRows, strategy: c.strategy });
    const label = `${c.n} seats, ${c.strategy}, min ${c.minRows} rows`;
    assert.equal(seats.length, c.count, label);
    c.first.forEach(([x, y], i) => { close(seats[i].x, x, 2e-5); close(seats[i].y, y, 2e-5); });
    c.last.forEach(([x, y], i) => { const s = seats[seats.length - c.last.length + i]; close(s.x, x, 2e-5); close(s.y, y, 2e-5); });
  }
});

test('factions are seated left to right, and an empty house is drawable', () => {
  const factions = [
    { id: 'a', name: 'A', color: '#111111', members: [{ name: 'x' }, { name: 'y' }] },
    { id: 'b', name: 'B<', color: '#222222', members: [{ name: 'z' }] },
  ];
  assert.deepEqual(assignSeats(factions).seats.map((s) => s.member.name), ['x', 'y', 'z']);
  assert.equal(toSvg(factions).match(/<circle/g).length, 3);
  assert.ok(toSvg(factions).includes('B&lt;'));
  assert.deepEqual(assignSeats([]).seats, []);
});
