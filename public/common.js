// Shared by the public house and the console.
const GROUND = [6, 16, 22];
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const luminance = (c) => {
  const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a, b) => { const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x); return (hi + 0.05) / (lo + 0.05); };

/** The faction colour, lightened only as far as text on the dark ground needs. */
export function readable(hex, target = 5) {
  const base = rgb(hex);
  for (let mix = 0; mix <= 1; mix += 0.05) {
    const c = base.map((v) => Math.round(v + (255 - v) * mix));
    if (contrast(c, GROUND) >= target) return `rgb(${c.join(' ')})`;
  }
  return '#fff';
}
/** Lines and small marks: the faction colour itself unless it would vanish into the ground. */
export const edgeOf = (hex) => readable(hex, 2);

/** el('p.bio', { text }, child, ...) — text is always set as text, never as markup. */
export function el(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const node = document.createElement(tag || 'div');
  if (classes.length) node.className = classes.join(' ');
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'text') node.textContent = value;
    else if (key === 'vars') for (const [name, v] of Object.entries(value)) node.style.setProperty(`--${name}`, v);
    else if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.filter((c) => c != null && c !== false));
  return node;
}

export const faceUrl = (member) => (member.uuid ? `/avatar/${member.uuid}.png` : '/img/head.svg');
export const face = (member, size) => el('img.face', { src: faceUrl(member), alt: '', width: size, height: size, loading: 'lazy', decoding: 'async' });
export const emblem = (faction) => (faction.logo
  ? el('span.emblem', { vars: { tint: faction.color, logo: `url("/logo/${faction.logo}")` } })
  : el('span.emblem.plain', { vars: { tint: faction.color } }));
export const profileUrl = (settings, name) => settings.profileUrl.replaceAll('{id}', encodeURIComponent(name));

export const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* private window */ } },
};
