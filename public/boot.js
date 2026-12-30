// Runs before the first paint. The opening plays once per visit, never blocks a click and is cut short by any input.
(() => {
  const root = document.documentElement;
  let seen = '1';
  try {
    seen = sessionStorage.getItem('repre-opened');
    sessionStorage.setItem('repre-opened', '1');
  } catch { /* no storage: no opening */ }
  if (seen || location.hash || document.referrer.startsWith(`${location.origin}/`) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  root.classList.add('opening');
  const end = () => root.classList.remove('opening');
  setTimeout(end, 1250);
  for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(type, end, { once: true, passive: true });
})();
