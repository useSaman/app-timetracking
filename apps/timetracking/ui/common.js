// Shared by the pages. bridge.js is copied from extension-sdk/bridge/bridge.js.
// Values from the server and from saman are data, never markup: only textContent is used.
import { connect } from './bridge.js';

export async function start(onContext) {
  const bridge = await connect();
  const ctx = await bridge.context();
  document.documentElement.dataset.theme = ctx.theme.mode;
  german = String(ctx.locale).startsWith('de');
  document.documentElement.lang = german ? 'de' : 'en';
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

const DE = {
  'Time on': 'Zeit auf', 'Log time on': 'Zeit buchen auf', you: 'du', Estimate: 'Schätzung', Remaining: 'Verbleibend',
  Save: 'Speichern', Book: 'Buchen', 'comment on the issue': 'Kommentar am Vorgang', 'What did you do?': 'Was hast du gemacht?',
  Time: 'Zeit', Note: 'Notiz', Date: 'Datum', 'Delete booking': 'Buchung löschen', Delete: 'Löschen', Person: 'Person',
  Issue: 'Vorgang', Booked: 'Gebucht', Logged: 'Gebucht', 'Last 14 days': 'Letzte 14 Tage', 'Try 45, 1.5h or 1h 30m': 'Zum Beispiel 45, 1,5h oder 1h 30m',
};
let german = false;
export const tr = (text) => (german ? (DE[text] ?? text) : text);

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
  if ((m = t.match(/^(\d+)\s*h\s*0?(\d+)\s*m?$/))) return Number(m[1]) * 60 + Number(m[2]);
  if ((m = t.match(/^(\d+)\s*m$/))) return Number(m[1]);
  return null;
}

/** The booking form. `after` runs once a booking was saved. */
export function bookingForm(bridge, ctx, after) {
  const time = el('input', { type: 'text', required: true, placeholder: '1h 30m', ariaLabel: tr('Time') });
  time.size = 8;
  const note = el('input', { type: 'text', maxLength: 1000, placeholder: tr('What did you do?'), ariaLabel: tr('Note') });
  const date = el('input', { type: 'date', ariaLabel: tr('Date'), value: new Date().toLocaleDateString('sv') });
  const comment = el('input', { type: 'checkbox' });
  const error = el('span', { className: 'error', role: 'alert' });
  const form = el('form', {}, time, date, note, el('label', {}, comment, ` ${tr('comment on the issue')}`), el('button', { type: 'submit' }, tr('Book')), error);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    const minutes = parseDuration(time.value);
    if (!minutes) { error.textContent = tr('Try 45, 1.5h or 1h 30m'); return; }
    try {
      await ask(bridge, 'POST', '/entries', { body: { minutes, note: note.value, date: date.value } });
      if (comment.checked) {
        // As the person, within the scopes the administrator granted this app.
        await bridge.api('POST', `/cards/${ctx.issue.id}/activities`, {
          body: { type: 'comment', content: { content: `${tr('Logged')} ${hm(minutes)}${note.value ? `: ${note.value}` : ''}` } },
        });
      }
      time.value = '';
      note.value = '';
      await bridge.toast('success', `${tr('Booked')} ${hm(minutes)}`);
      await after();
    } catch (err) {
      error.textContent = err.message;
    }
  });
  return form;
}
