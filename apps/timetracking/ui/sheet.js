import { ask, el, hm, start, tr } from './common.js';

const root = document.getElementById('app');
const daysAgo = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);

try {
  await start(async (bridge) => {
    const data = await ask(bridge, 'GET', '/sheet', { query: { from: daysAgo(14) } });
    const rows = data.entries.map((e) =>
      el('tr', {}, el('td', {}, e.date), el('td', {}, e.issue, e.title ? ` ${e.title}` : ''), el('td', {}, e.note), el('td', { className: 'n' }, hm(e.minutes))),
    );
    root.replaceChildren(
      el('h2', {}, `${tr('Last 14 days')}: ${hm(data.total)}`),
      el('table', {}, el('tr', {}, el('th', {}, tr('Date')), el('th', {}, tr('Issue')), el('th', {}, tr('Note')), el('th', { className: 'n' }, tr('Time'))), ...rows),
    );
    await bridge.resize(document.body.scrollHeight + 16);
  });
} catch (e) {
  root.textContent = e.message;
}
