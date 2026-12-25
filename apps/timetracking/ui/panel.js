import { ask, bookingForm, el, hm, parseDuration, start, tr } from './common.js';

const root = document.getElementById('app');

/** Original and remaining estimate; a person who may write can change them. */
function estimateForm(bridge, data, after) {
  const field = (name, value) => {
    const input = el('input', { type: 'text', size: 8, value: value === null ? '' : hm(value), disabled: !data.can.write });
    return { input, label: el('label', {}, `${tr(name)} `, input) };
  };
  const original = field('Estimate', data.estimate.original);
  const remaining = field('Remaining', data.estimate.remaining);
  const error = el('span', { className: 'error', role: 'alert' });
  const form = el('form', {}, original.label, remaining.label, error);
  if (data.can.write) form.append(el('button', { type: 'submit' }, tr('Save')));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const read = ({ input }) => (input.value.trim() === '' ? null : (parseDuration(input.value) ?? undefined));
    const body = { original: read(original), remaining: read(remaining) };
    if (body.original === undefined || body.remaining === undefined) { error.textContent = tr('Try 45, 1.5h or 1h 30m'); return; }
    try {
      await ask(bridge, 'PUT', '/estimate', { body });
      await after();
    } catch (err) {
      error.textContent = err.message;
    }
  });
  return form;
}

async function render(bridge, ctx) {
  const data = await ask(bridge, 'GET', '/entries');
  const again = () => render(bridge, ctx);
  const list = el('ul');
  for (const e of data.entries.slice(0, 8)) {
    const del = el('button', { type: 'button', ariaLabel: tr('Delete booking'), title: tr('Delete') }, '×');
    del.hidden = !(data.can.admin || (data.can.write && e.user.id === ctx.user.id));
    del.addEventListener('click', async () => {
      await ask(bridge, 'DELETE', `/entries/${e.id}`);
      await again();
    });
    list.append(el('li', {}, el('span', { className: 'grow' }, `${e.user.name}: ${e.note || '–'} `, el('span', { className: 'muted' }, e.date)), el('strong', {}, hm(e.minutes)), del));
  }
  root.replaceChildren(
    el('h2', {}, `${tr('Time on')} ${ctx.issue.key}`),
    el('div', { className: 'total' }, hm(data.total), el('span', { className: 'muted' }, ` · ${tr('you')} ${hm(data.mine)}`)),
    estimateForm(bridge, data, again),
    list,
    ...(data.can.write ? [bookingForm(bridge, ctx, again)] : []),
  );
  await bridge.resize(document.body.scrollHeight + 16);
}

try {
  await start(render);
} catch (e) {
  root.textContent = e.message;
}
