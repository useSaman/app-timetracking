// Shared by the pages. bridge.js is copied from work-extension-sdk/bridge/bridge.js.
// Values from the server and from work are data, never markup: only textContent is used.
import { connect } from './bridge.js';

export async function start(onContext) {
  const bridge = await connect();
  const ctx = await bridge.context();
  document.documentElement.dataset.theme = ctx.theme.mode;
  bridge.on('theme.changed', ({ mode }) => { document.documentElement.dataset.theme = mode; });
  await onContext(bridge, ctx);
  bridge.on('context.changed', (c) => onContext(bridge, c));
  bridge.ready();
  return bridge;
}

export const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/** 90 -> "1h 30m". */
export const hm = (minutes) => `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;

/** Calls the server of the app; a refusal of the server becomes an Error with its message. */
export async function ask(bridge, method, path, opts) {
  const r = await bridge.app(method, path, opts);
  if (r.status >= 400) throw new Error(r.body?.error ?? `the server answered ${r.status}`);
  return r.body;
}

/** "90", "1.5h", "1h30", "45m" -> minutes, or null. */
export function parseDuration(text) {
  const t = text.trim().toLowerCase();
  let m;
  if ((m = t.match(/^(\d+)$/))) return Number(m[1]);
  if ((m = t.match(/^(\d+(?:[.,]\d+)?)\s*h$/))) return Math.round(Number(m[1].replace(',', '.')) * 60);
  if ((m = t.match(/^(\d+)\s*h\s*(\d+)\s*m?$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = t.match(/^(\d+)\s*m$/))) return Number(m[1]);
  return null;
}

/** The booking form. `after` runs once a booking was saved. */
export function bookingForm(bridge, ctx, after) {
  const time = el('input', { type: 'text', required: true, placeholder: '1h 30m', ariaLabel: 'Time' });
  time.size = 8;
  const note = el('input', { type: 'text', maxLength: 500, placeholder: 'What did you do?', ariaLabel: 'Note' });
  const comment = el('input', { type: 'checkbox' });
  const error = el('span', { className: 'error', role: 'alert' });
  const form = el('form', {}, time, note, el('label', {}, comment, ' comment on the issue'), el('button', { type: 'submit' }, 'Book'), error);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    const minutes = parseDuration(time.value);
    if (!minutes) { error.textContent = 'Try 45, 1.5h or 1h 30m'; return; }
    try {
      await ask(bridge, 'POST', '/entries', { body: { issue: ctx.issue.key, minutes, note: note.value } });
      if (comment.checked) {
        // As the person, within the scopes the administrator granted this app.
        await bridge.api('POST', `/cards/${ctx.issue.id}/activities`, {
          body: { type: 'comment', content: { content: `Logged ${hm(minutes)}${note.value ? `: ${note.value}` : ''}` } },
        });
      }
      time.value = '';
      note.value = '';
      await bridge.toast('success', `Booked ${hm(minutes)}`);
      await after();
    } catch (err) {
      error.textContent = err.message;
    }
  });
  return form;
}
