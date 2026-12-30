// Places seen from above block by block, laid over the land drawn from their biomes. The pictures are made by
// dev/survey.mjs, cut into tiles, and once more with several blocks in a pixel for when one is further away.

/** Where they lie, in blocks: the corner in the north-west, and how far they reach. */
export const SURVEYS = [
  { name: 'anyun', world: 'world', x: -21520, z: 10980, w: 2040, h: 1540 }, // 安芸工业区 and the land around it
];
export const TILE = 256; // pixels
export const LEVELS = [1, 2, 4]; // blocks that one pixel stands for
const COARSE = LEVELS.at(-1);
const [FROM, FULL] = [0.02, 0.05]; // pixels per block between which they appear
const EXACT = 4; // pixels of the screen for a block, from which on one more or less is not to be seen
const SHOWN = 220; // ms
const SPARE = 24; // enlarged tiles kept though they are not in sight

/** `redraw` is called when there is more to be seen. */
export function createSurvey(redraw) {
  const tiles = new Map();
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let due = false;
  const soon = () => { if (due) return; due = true; requestAnimationFrame(() => { due = false; redraw(); }); };

  function load(path) {
    const one = { image: null, since: 0, large: null, times: 0 };
    tiles.set(path, one);
    fetch(new URL(`./survey/${path}`, import.meta.url)).then((res) => { if (!res.ok) throw new Error(res.status); return res.blob(); }).then((data) => createImageBitmap(data))
      .then((image) => { Object.assign(one, { image, since: performance.now() }); soon(); }, () => { /* the land is still there */ });
    return one;
  }
  /** Blocks of whole pixels, a few more than needed: made smaller again they are all of one size, without a blur. */
  function enlarge(one, times) {
    if (one.times === times) return;
    one.times = times;
    createImageBitmap(one.image, { resizeWidth: one.image.width * times, resizeHeight: one.image.height * times, resizeQuality: 'pixelated' }).then((large) => {
      if (one.times !== times) { large.close(); return; }
      one.large?.close();
      one.large = large;
      soon();
    }, () => { /* an older browser: then some blocks are a pixel wider than others */ });
  }
  function tidy(used) {
    const spare = [...tiles.values()].filter((one) => one.large && !used.has(one));
    for (const one of spare.slice(0, -SPARE)) { one.large.close(); Object.assign(one, { large: null, times: 0 }); }
  }

  const levelFor = (size) => LEVELS.findLast((by) => by * size <= 1.4) ?? 1;
  /** The tiles of a level that are in sight, with where they go. */
  function inSight(place, by, { x, z, s }, ratio, [w, h]) {
    const side = TILE * by;
    const edge = (start, middle, wide, end, i) => Math.round(((start + Math.min(end, i * side) - middle) * s + wide / 2) * ratio);
    const range = (start, middle, wide, end) => [Math.max(0, Math.floor((middle - wide / 2 / s - start) / side)), Math.min(Math.ceil(end / side), Math.ceil((middle + wide / 2 / s - start) / side))];
    const [[a0, a1], [b0, b1]] = [range(place.x, x, w, place.w), range(place.z, z, h, place.h)];
    const found = [];
    for (let b = b0; b < b1; b += 1) for (let a = a0; a < a1; a += 1) {
      const [left, top] = [edge(place.x, x, w, place.w, a), edge(place.z, z, h, place.h, b)];
      const path = `${place.name}/${by}/${a}-${b}.png`;
      found.push({ path, one: tiles.get(path), at: [left, top, edge(place.x, x, w, place.w, a + 1) - left, edge(place.z, z, h, place.h, b + 1) - top] });
    }
    return found;
  }

  /** Draws what is in sight; `ratio` is how many pixels of the screen one of the page has. While `moving`, nothing is asked for that may not be needed; on the way to `goal`, another such view, what is needed there is. */
  return function draw(pen, ratio, [w, h], { world, x, z, s }, moving, goal = null) {
    if (goal?.s > FROM) for (const place of SURVEYS) if (place.world === world) for (const tile of inSight(place, levelFor(goal.s * ratio), goal, ratio, [w, h])) if (!tile.one) load(tile.path);
    if (s <= FROM) return;
    const size = s * ratio;
    const now = performance.now();
    const fine = levelFor(size);
    const times = size > 1 && size < EXACT && size % 1 > 0.001 ? Math.ceil(size) : 0;
    const used = new Set();
    pen.setTransform(1, 0, 0, 1, 0, 0);
    for (const place of SURVEYS) {
      if (place.world !== world) continue;
      const come = ({ one }) => (!one?.image ? 0 : still.matches ? 1 : Math.min(1, (now - one.since) / SHOWN));
      const seen = (by) => inSight(place, by, { x, z, s }, ratio, [w, h]);
      const wanted = seen(fine);
      const whole = wanted.every((tile) => come(tile) === 1);
      // Until all of it is there, what there is of the others shows through, the coarsest first.
      for (const by of whole ? [fine] : [...LEVELS.filter((one) => one !== fine).toReversed(), fine]) {
        for (const tile of by === fine ? wanted : seen(by)) {
          if (!tile.one && (by === COARSE || (by === fine && !moving))) tile.one = load(tile.path);
          const shown = come(tile);
          if (!shown) continue;
          if (shown < 1) soon();
          const { one } = tile;
          const enlarged = by === 1 && times > 0;
          if (enlarged && !moving) enlarge(one, times);
          used.add(one);
          const picture = enlarged && one.large ? one.large : one.image;
          pen.globalAlpha = shown * Math.min(1, (s - FROM) / (FULL - FROM));
          pen.imageSmoothingEnabled = picture !== one.image || by > 1 || size < 1;
          pen.imageSmoothingQuality = 'low';
          pen.drawImage(picture, ...tile.at);
        }
      }
    }
    pen.globalAlpha = 1;
    if (!moving) tidy(used);
  };
}
