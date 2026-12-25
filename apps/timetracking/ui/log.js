import { bookingForm, el, start, tr } from './common.js';

const root = document.getElementById('app');
try {
  await start(async (bridge, ctx) => {
    // After a booking the dialog closes (ui.close).
    root.replaceChildren(el('h2', {}, `${tr('Log time on')} ${ctx.issue.key}`), bookingForm(bridge, ctx, () => bridge.close()));
  });
} catch (e) {
  root.textContent = e.message;
}
