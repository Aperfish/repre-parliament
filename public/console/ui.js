// How the console talks to the person: messages, dialogs and the parts forms are made of.
import { el } from '../common.js';

const dialog = document.getElementById('dialog');
const box = document.getElementById('toast');

/* ---- Messages ---- */
let timer;
/** Lies above an open dialog too, where only its text matters: the button works once the dialog is closed. */
export function toast(message, { bad = false, action } = {}) {
  clearTimeout(timer);
  box.classList.toggle('bad', bad);
  box.replaceChildren(el('span', { text: message }), ...(action ? [el('button.btn', { type: 'button', text: action.label, onclick: () => { hide(); action.run(); } })] : []));
  if (box.matches(':popover-open')) box.hidePopover();
  box.showPopover();
  timer = setTimeout(hide, action ? 9000 : 4500);
}
const hide = () => { if (box.matches(':popover-open')) box.hidePopover(); };
export const attempt = async (work) => { try { return await work(); } catch (error) { toast(error.message, { bad: true }); return null; } };

/* ---- Focus: lists are drawn anew after every change, so what had the focus is found again by its key ---- */
export const focusKey = () => document.activeElement?.closest('[data-key]')?.dataset.key;
export function refocus(key) {
  if (!key || (document.activeElement && document.activeElement !== document.body)) return;
  document.querySelector(`[data-key="${CSS.escape(key)}"]`)?.focus({ preventScroll: true });
}

/* ---- Dialogs ---- */
let cameFrom;
let touched = false;
export function openDialog(title, fields, { save = '保存', onsave, extra } = {}) {
  const error = el('p.error', { role: 'alert', hidden: true });
  const submit = el('button.btn.primary', { text: save });
  const form = el('form', { method: 'dialog' }, el('h2', { text: title }), el('div.fields', {}, ...fields), error,
    el('div.foot', {}, extra, el('span.spacer'), el('button.btn', { type: 'button', text: onsave ? '取消' : '关闭', onclick: () => dialog.close() }), onsave && submit));
  touched = false;
  if (onsave) form.addEventListener('input', () => { touched = true; });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!onsave) return;
    error.hidden = true;
    submit.disabled = true;
    try { await onsave(form); dialog.close(); } catch (problem) { error.textContent = problem.message; error.hidden = false; error.scrollIntoView({ block: 'nearest' }); } finally { submit.disabled = false; }
  });
  dialog.replaceChildren(form);
  if (!dialog.open) { cameFrom = focusKey(); dialog.showModal(); }
  return form;
}
export const closeDialog = () => dialog.close();
// Escape does not throw away what was typed without a word.
dialog.addEventListener('cancel', (e) => {
  if (!touched) return;
  e.preventDefault();
  touched = false;
  const error = dialog.querySelector('.error');
  error.textContent = '还没有保存。再按一次 Esc 就放弃这些修改。';
  error.hidden = false;
});
// The event comes late: another dialog may have opened in the meantime.
dialog.addEventListener('close', () => { if (dialog.open) return; dialog.replaceChildren(); refocus(cameFrom); });

export const field = (label, control, note) => el('label', {}, label, control, note && el('span.note', { text: note }));
export const textarea = (name, value, rows, max, placeholder) => { const t = el('textarea', { name, rows, maxlength: max, placeholder }); t.value = value; return t; };
export const button = (kind, text, label, onclick, key) => el(`button.${kind}`, { type: 'button', text, 'aria-label': label === text ? null : label, 'data-key': key, onclick });

/* ---- Views ---- */
/** The head every section has: its name, one line on how things stand, and what one can do there. */
export const viewHead = (title, status, ...actions) => el('header.view-head', {},
  el('div', {}, el('h1', { tabindex: -1, text: title }), typeof status === 'string' ? el('p', { text: status }) : status),
  el('div.actions', {}, ...actions));
export const chip = (text, count, on, onclick, props = {}) => el('button.chip', { type: 'button', 'aria-pressed': String(on), onclick, ...props }, el('span', { text }), count != null && el('b', { text: count }));

export const when = (at) => new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
export function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
