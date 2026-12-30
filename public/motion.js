// Movement shared by the sections: what appears on scroll, numbers that count, the marker in the navigation.
const root = document.documentElement;
export const still = matchMedia('(prefers-reduced-motion: reduce)');
export const EASE = 'cubic-bezier(.16, 1, .3, 1)';

// Hidden-until-seen styles depend on this class, so without this script everything is simply there.
root.classList.add('motion');
document.addEventListener('visibilitychange', () => root.toggleAttribute('data-page-hidden', document.hidden));

/** The page has come out of the one of the machines, see passage.js. */
export const turned = root.classList.contains('turned');
/** While the one page is still turning into the other, whatever would make an entrance is simply there. */
export function skip(node) {
  if (!root.classList.contains('arriving')) return;
  for (const run of node.getAnimations({ subtree: true })) if (run.effect.getComputedTiming().endTime < Infinity && run.timeline === document.timeline) run.finish();
}

const seen = new IntersectionObserver((entries) => {
  let n = 0;
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    seen.unobserve(target);
    target.style.setProperty('--wait', `${Math.min(n, 4) * 50}ms`);
    target.classList.add('seen');
    target.dispatchEvent(new Event('seen'));
    skip(target);
    n += 1;
  }
}, { rootMargin: '0px 0px -12% 0px' });
/** Milliseconds until the opening's curtain starts to part; 0 when there is none. */
export function untilOpen() {
  if (!root.classList.contains('opening')) return 0;
  const [run] = document.querySelector('.curtain i').getAnimations();
  return run ? Math.max(0, 640 - run.currentTime) : 0;
}

/** Marks nodes that come in when they are first scrolled to. */
export function reveal(...nodes) { for (const node of nodes) { node.classList.add('reveal'); seen.observe(node); } }

const grouped = new Intl.NumberFormat('zh-CN');
/** Counts from zero to `to`, once. */
export function countUp(node, to, { delay = 0, duration = 760 } = {}) {
  const write = (n) => { node.textContent = grouped.format(n); };
  if (still.matches || to < 2) { write(to); return; }
  write(0);
  const start = performance.now() + delay;
  const tick = (now) => {
    const t = Math.min(1, Math.max(0, (now - start) / duration));
    write(Math.round(to * (1 - (1 - t) ** 4)));
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/* ---- Navigation ---- */
const nav = document.getElementById('nav');
const mark = nav.querySelector('.nav-mark');
const links = new Map([...nav.querySelectorAll('a[href^="#"]')].map((a) => [document.querySelector(a.hash), a]));
let places = new Map();
let here = [...links.keys()][0];
function place() {
  const { x, width } = places.get(here) ?? { x: 0, width: 0 };
  mark.style.transform = `translateX(${x}px) scaleX(${width / 100})`;
}
new ResizeObserver(() => {
  places = new Map([...links].map(([section, a]) => [section, { x: a.offsetLeft, width: a.offsetWidth }]));
  place();
}).observe(nav);
const crossing = new Set();
const middle = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) crossing[isIntersecting ? 'add' : 'delete'](target);
  const sections = [...links.keys()];
  // With none in the middle and one just gone above it, only the foot of the page is left: that belongs to the last.
  if (crossing.size) here = sections.findLast((s) => crossing.has(s)); else if (entries.some((e) => e.boundingClientRect.bottom <= innerHeight / 2)) here = sections.at(-1);
  for (const [section, a] of links) if (section === here) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
  place();
}, { rootMargin: '-50% 0px -50% 0px' });
for (const section of links.keys()) middle.observe(section);
/** Takes a section and its link away, when there is nothing to show in it. */
export function drop(section) {
  links.get(section)?.remove();
  links.delete(section);
  middle.unobserve(section);
  section.remove();
}

/* ---- Opened at a section: it stays in place while the ones above it fill up, until somebody moves ---- */
const aim = [...links.keys()].find((section) => `#${section.id}` === location.hash);
if (aim && performance.getEntriesByType('navigation')[0]?.type === 'navigate') {
  const keep = new ResizeObserver(() => aim.scrollIntoView({ behavior: 'instant' }));
  for (const section of links.keys()) if (section.compareDocumentPosition(aim) & Node.DOCUMENT_POSITION_FOLLOWING) keep.observe(section);
  const free = () => keep.disconnect();
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) addEventListener(type, free, { once: true, passive: true });
  setTimeout(free, 8000);
}

/* ---- The chamber stays in place while the news slides over it ---- */
const hall = document.getElementById('hall');
hall.addEventListener('focusin', ({ target }) => {
  const cover = document.getElementById('news').getBoundingClientRect().top;
  if (target.matches(':focus-visible') && target.getBoundingClientRect().bottom > cover) scrollTo({ top: 0, behavior: 'instant' });
});
