// What visitors and editors type, checked and trimmed. A message in an InputError is shown to them as it is.
export class InputError extends Error {}
export const fail = (message) => { throw new InputError(message); };

export const text = (value, label, max, { required = false } = {}) => {
  const s = String(value ?? '').trim();
  if (required && !s) fail(`${label}不能为空`);
  if ([...s].length > max) fail(`${label}最多 ${max} 个字`);
  return s;
};
export const httpUrl = (value, label) => {
  const s = text(value, label, 300);
  if (s && !/^https?:\/\/[^\s]+$/i.test(s)) fail(`${label}需要以 http:// 或 https:// 开头`);
  return s;
};
export const playerName = (value) => {
  const s = String(value ?? '').trim();
  if (!/^[^\s/\\?#%&<>"'`]{1,32}$/.test(s)) fail(`“${s.slice(0, 40)}”不是有效的玩家 ID`);
  return s;
};
export const integer = (value, min, max, label) => {
  const n = Number(value);
  return Number.isInteger(n) && n >= min && n <= max ? n : fail(`${label}应为 ${min} 到 ${max} 的整数`);
};
/** An id from an exported file or an undone deletion, if it may be used again. */
export const knownId = (value) => (/^[\w-]{1,40}$/.test(value ?? '') ? String(value) : null);
