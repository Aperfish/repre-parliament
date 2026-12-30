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
    const bar = () => document.querySelector('.bar').getBoundingClientRect().height;
    /** The slanted left rim of the map on the home page, as a line that is `at` this far right where the frame begins and goes `per` pixel down. Null when it takes the whole width, as on small screens. */
    const rimOf = ({ left, top, width, height }) => {
      if (left < 1) return null;
      const read = getComputedStyle(root);
      const probe = document.body.appendChild(Object.assign(document.createElement('i'), { className: 'blade' }));
      probe.style.width = read.getPropertyValue('--lean');
      const lean = probe.getBoundingClientRect().width;
      probe.style.width = read.getPropertyValue('--cut');
      const cut = probe.getBoundingClientRect().width;
      probe.remove();
      const high = height - cut - 6;
      return { at: left + lean + (lean * (top + 0.4 * cut + 6 - bar())) / high, per: -lean / high };
    };
    /** Moves what is on both pages, without the browser changing sizes, for which it would have to paint every picture anew. */
    const move = () => {
      const runs = [];
      const own = new Map(document.getAnimations().map((run) => [run.effect.pseudoElement?.match(/^::view-transition-group\((atlas|title)\)$/)?.[1], run]));
      const run = (name, part, transform, { duration, easing }) => runs.push(root.animate({ transform }, { pseudoElement: `::view-transition-${part}(${name})`, duration, easing, fill: 'both' }));
      const title = own.get('title');
      if (title) {
        const [{ transform, height, easing }] = title.effect.getKeyframes();
        const { duration } = title.effect.getTiming();
        title.cancel();
        const there = getComputedStyle(root, '::view-transition-group(title)');
        const [from, to] = [new DOMMatrix(transform), new DOMMatrix(there.transform)];
        run('title', 'group', [`translate(${from.e}px, ${from.f}px) scale(${parseFloat(height ?? there.height) / parseFloat(there.height)})`, `translate(${to.e}px, ${to.f}px) scale(1)`], { duration, easing });
      }
      const home = location.pathname === HOME;
      const timing = { duration: parseFloat(getComputedStyle(root).getPropertyValue('--turn')) * 1000, easing: getComputedStyle(root).getPropertyValue('--glide') };
      // Where the map lies on the home page: seen there just now, or on this page.
      let small = null;
      const atlas = own.get('atlas');
      if (atlas) {
        const [{ transform, width, height }] = atlas.effect.getKeyframes();
        atlas.cancel(); // or it would tell where the map comes from
        const there = getComputedStyle(root, '::view-transition-group(atlas)');
        const { e, f } = new DOMMatrix(home ? there.transform : transform);
        small = { left: e, top: f, width: parseFloat(home ? there.width : width ?? there.width), height: parseFloat(home ? there.height : height ?? there.height) };
      }
      const [wide, high, top] = [root.clientWidth, innerHeight - bar(), bar()];
      const rim = small ? rimOf(small) : { at: wide + wide * 0.08, per: -0.12 };
      root.style.setProperty('--frame-h', `${high}px`);
      root.style.setProperty('--small-x', `${small?.left ?? 0}px`);
      root.style.setProperty('--small-y', `${(small?.top ?? 0) - top}px`);
      const { at, per } = rim ?? { at: 0, per: 0 };
      root.style.setProperty('--frame-w', `${wide + Math.ceil(-per * high) + 2}px`);
      root.classList.add('unrolling');
      const lean = `skewX(${Math.atan(per)}rad)`;
      const back = `skewX(${-Math.atan(per)}rad)`;
      const way = (list) => (home ? list.toReversed() : list);
      run('atlas', 'group', way([`translate(0px, ${top}px) translateX(${at}px) ${lean}`, `translate(0px, ${top}px) translateX(0px) ${lean}`]), timing);
      run('atlas', 'image-pair', way([`${back} translateX(${-at}px)`, `${back} translateX(0px)`]), timing);
      run('blade', 'group', way([`translate(0px, ${top}px) translateX(${at - 5}px) ${lean}`, `translate(0px, ${top}px) translateX(-14px) ${lean}`]), timing);
      if (!rim) root.style.setProperty('--blade', 0);
      // The new page has never been painted. That takes a moment, in which the movement would run on unseen: it begins
      // again after that. To hold it instead would have everything painted twice.
      const all = document.getAnimations().filter((one) => one.effect.pseudoElement?.startsWith('::view-transition'));
      const frames = (n) => requestAnimationFrame(() => { if (n) frames(n - 1); else for (const one of all) if (one.playState === 'running' && one.currentTime < 300) one.currentTime = 0; });
      frames(2);
      return runs;
    };
    addEventListener('pageswap', look);
    addEventListener('pagereveal', ({ viewTransition }) => {
      if (!viewTransition) return;
      look();
      arrive();
      const blade = document.createElement('i');
      blade.className = 'blade';
      document.body.append(blade);
      const runs = viewTransition.ready.then(move, () => []); // or there is none after all
      viewTransition.finished.finally(async () => { blade.remove(); for (const run of await runs) run.cancel(); root.classList.remove('unrolling'); root.style.removeProperty('--blade'); });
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
