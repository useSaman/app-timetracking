import { ask, bookingForm, el, hm, start } from './common.js';

const root = document.getElementById('app');

async function render(bridge, ctx) {
  const data = await ask(bridge, 'GET', '/entries', { query: { issue: ctx.issue.key } });
  const list = el('ul');
  for (const e of data.entries.slice(0, 8)) {
    const del = el('button', { type: 'button', ariaLabel: 'Delete booking', title: 'Delete' }, '×');
    del.hidden = e.user.id !== ctx.user.id;
    del.addEventListener('click', async () => {
      await ask(bridge, 'DELETE', `/entries/${e.id}`);
      await render(bridge, ctx);
    });
    list.append(el('li', {}, el('span', { className: 'grow' }, `${e.user.name}: ${e.note || '–'} `, el('span', { className: 'muted' }, e.date)), el('strong', {}, hm(e.minutes)), del));
  }
  root.replaceChildren(
    el('h2', {}, 'Time on ', ctx.issue.key),
    el('div', { className: 'total' }, hm(data.total), el('span', { className: 'muted' }, ` · you ${hm(data.mine)}`)),
    list,
    bookingForm(bridge, ctx, () => render(bridge, ctx)),
  );
  await bridge.resize(document.body.scrollHeight + 16);
}

try {
  await start(render);
} catch (e) {
  root.textContent = e.message;
}
