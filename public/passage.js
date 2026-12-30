// Between the home page and the page of the machines. Browsers that know how turn the one into the other, with the map
// as what stays (passage.css says how); in the others a slanted sheet closes over the first and opens over the second.
(() => {
  const root = document.documentElement;
  const KEY = 'repre-passage';
  const HOME = '/';
  const able = 'CSSViewTransitionRule' in window && 'onpagereveal' in window;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const away = ({ pathname }) => [HOME, '/machines'].includes(pathname) && pathname !== location.pathname;
  // Opened out of the other page, or gone back to: what is on this one was there all along and makes no entrance.
  const from = document.referrer.startsWith(`${location.origin}/`) && new URL(document.referrer);
  if ((from && away(from)) || performance.getEntriesByType('navigation')[0]?.type === 'back_forward') root.classList.add('turned');
  /** While the page comes in, and a little after. Counted from the first picture, however long that took. */
  const arrive = () => { root.classList.add('arriving'); requestAnimationFrame(() => setTimeout(() => root.classList.remove('arriving'), 1500)); };

  document.addEventListener('click', (e) => {
    const link = e.target.closest?.('a[href]');
    if (!link || e.defaultPrevented || e.button || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey || link.target || link.origin !== location.origin || !away(link)) return;
    root.classList.add('going'); // seen only if the other page keeps one waiting
    setTimeout(() => root.classList.remove('going'), 20_000); // or it was given up
    if (able || still.matches) return;
    e.preventDefault();
    try { sessionStorage.setItem(KEY, Date.now()); } catch { /* it just opens without the sheet */ }
    root.style.setProperty('--way', location.pathname === HOME ? 1 : -1);
    root.classList.add('closing');
    setTimeout(() => { location.href = link.href; }, 400);
  });

  if (able) {
    /** The map on the home page is part of it only when it is to be seen. */
    const look = () => {
      const box = document.querySelector('.sites')?.getBoundingClientRect();
      root.classList.toggle('apart', Boolean(box) && (box.bottom < innerHeight * 0.25 || box.top > innerHeight * 0.75));
    };
    /**
     * Left alone, the browser changes the size of what is on both pages together with its place, and has to lay it out
     * anew for every picture. The same way without that: the map keeps its middle, the title is scaled.
     */
    const smooth = () => {
      const runs = [];
      for (const own of document.getAnimations()) {
        const { pseudoElement } = own.effect;
        const [, name] = pseudoElement?.match(/^::view-transition-group\((atlas|title)\)$/) ?? [];
        if (!name) continue;
        const [{ transform, width, height, easing }] = own.effect.getKeyframes();
        const { duration } = own.effect.getTiming();
        own.cancel();
        const there = getComputedStyle(root, pseudoElement);
        const [from, to] = [new DOMMatrix(transform), new DOMMatrix(there.transform)];
        const [w, h, wide, high] = [width ?? there.width, height ?? there.height, there.width, there.height].map(parseFloat);
        const start = name === 'atlas' ? `translate(${from.e + (w - wide) / 2}px, ${from.f + (h - high) / 2}px)` : `translate(${from.e}px, ${from.f}px) scale(${h / high})`;
        runs.push(root.animate({ transform: [start, `translate(${to.e}px, ${to.f}px)${name === 'title' ? ' scale(1)' : ''}`] }, { pseudoElement, duration, easing, fill: 'both' }));
      }
      return runs;
    };
    addEventListener('pageswap', look);
    addEventListener('pagereveal', ({ viewTransition }) => {
      if (!viewTransition) return;
      look();
      arrive();
      root.style.setProperty('--wide', `${root.clientWidth}px`);
      const blade = document.createElement('i');
      blade.className = 'blade';
      document.body.append(blade);
      const runs = viewTransition.ready.then(smooth, () => []); // or there is none after all
      viewTransition.finished.finally(async () => { blade.remove(); for (const run of await runs) run.cancel(); });
    });
  }
  const open = () => {
    if (still.matches) return;
    root.style.setProperty('--way', location.pathname === HOME ? -1 : 1);
    root.classList.remove('closing');
    root.classList.add('covered');
    const part = () => requestAnimationFrame(() => {
      if (root.classList.contains('parting')) return;
      arrive();
      root.classList.add('parting');
      setTimeout(() => root.classList.remove('covered', 'parting'), 700);
    });
    if (document.readyState === 'loading') { addEventListener('DOMContentLoaded', part, { once: true }); setTimeout(part, 3000); } else part();
  };
  addEventListener('pageshow', ({ persisted }) => {
    if (!persisted) return;
    root.classList.remove('going');
    if (root.classList.contains('closing')) open(); // it was left behind the closed sheet
  });
  try {
    const at = Number(sessionStorage.getItem(KEY));
    sessionStorage.removeItem(KEY);
    if (Date.now() - at < 20_000) open();
  } catch { /* no storage: no sheet */ }
})();
