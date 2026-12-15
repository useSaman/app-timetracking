import { ask, el, hm, start } from './common.js';

const root = document.getElementById('app');
try {
  await start(async (bridge, ctx) => {
    const data = await ask(bridge, 'GET', '/report', { query: { project: ctx.project.key } });
    const people = Object.entries(data.people).sort((a, b) => b[1] - a[1]);
    root.replaceChildren(
      el('h2', {}, `${ctx.project.name ?? ctx.project.key}: ${hm(data.total)}`),
      el('table', {}, el('tr', {}, el('th', {}, 'Person'), el('th', { className: 'n' }, 'Time')), ...people.map(([n, m]) => el('tr', {}, el('td', {}, n), el('td', { className: 'n' }, hm(m))))),
      el('table', {}, el('tr', {}, el('th', {}, 'Issue'), el('th', { className: 'n' }, 'Time')), ...data.issues.map((i) => el('tr', {}, el('td', {}, i.key, i.title ? ` ${i.title}` : ''), el('td', { className: 'n' }, hm(i.minutes))))),
    );
    await bridge.resize(document.body.scrollHeight + 16);
  });
} catch (e) {
  root.textContent = e.message;
}
