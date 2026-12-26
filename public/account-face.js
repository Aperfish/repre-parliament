import { el } from './common.js';

/** The blog picture, or the first letter of the name when there is none or it cannot be loaded. */
export function accountFace({ avatar, displayName }, size) {
  const letter = el('span.account-face', { 'aria-hidden': 'true', text: [...displayName][0]?.toUpperCase() ?? '?', vars: { size: `${size}px` } });
  if (!avatar) return letter;
  const img = el('img.account-face', { alt: '', width: size, height: size, vars: { size: `${size}px` } });
  img.addEventListener('error', () => img.replaceWith(letter));
  img.src = avatar;
  return img;
}
