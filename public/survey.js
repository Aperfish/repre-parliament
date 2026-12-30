// Places seen from above block by block, laid over the land drawn from their biomes. The pictures are made by
// dev/survey.mjs with one pixel for a block.

/** Where they lie, in blocks: the corner in the north-west, and how far they reach. */
export const SURVEYS = [
  { file: 'anyun.png', world: 'world', x: -20928, z: 11520, w: 288, h: 368 }, // 安芸工业区
];
const [FROM, FULL] = [0.05, 0.16]; // pixels per block between which they appear
const TIMES = 4; // as large as they are kept for scales at which a block is not a whole number of pixels
const SHOWN = 260; // ms

/** `redraw` is called when a picture has come. */
export function createSurvey(redraw) {
  const pictures = new Map();
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  function load(file) {
    const one = { image: null, large: null, since: 0 };
    pictures.set(file, one);
    const image = new Image();
    image.src = new URL(`./survey/${file}`, import.meta.url).href;
    image.decode().then(() => {
      const large = document.createElement('canvas');
      [large.width, large.height] = [image.naturalWidth * TIMES, image.naturalHeight * TIMES];
      const pen = large.getContext('2d');
      pen.imageSmoothingEnabled = false;
      pen.drawImage(image, 0, 0, large.width, large.height);
      Object.assign(one, { image, large, since: performance.now() });
      redraw();
    }, () => { /* the land is still there */ });
    return one;
  }

  /** Draws what is in sight; `ratio` is how many pixels of the screen one of the page has. */
  return function draw(pen, ratio, [w, h], { world, x, z, s }) {
    if (s <= FROM) return;
    for (const one of SURVEYS) {
      const [left, top] = [(one.x - x) * s + w / 2, (one.z - z) * s + h / 2];
      if (one.world !== world || left > w || top > h || left + one.w * s < 0 || top + one.h * s < 0) continue;
      const { image, large, since } = pictures.get(one.file) ?? load(one.file);
      if (!image) continue;
      const come = still.matches ? 1 : Math.min(1, (performance.now() - since) / SHOWN);
      if (come < 1) requestAnimationFrame(redraw);
      const size = s * ratio;
      const edge = (v) => Math.round(v * ratio);
      pen.setTransform(1, 0, 0, 1, 0, 0);
      pen.globalAlpha = come * Math.min(1, (s - FROM) / (FULL - FROM));
      pen.imageSmoothingEnabled = size < TIMES; // from there on a pixel more or less in a block is not to be seen
      pen.imageSmoothingQuality = 'high';
      pen.drawImage(size > 1 && size < TIMES ? large : image, edge(left), edge(top), edge(left + one.w * s) - edge(left), edge(top + one.h * s) - edge(top));
      pen.globalAlpha = 1;
    }
  };
}
