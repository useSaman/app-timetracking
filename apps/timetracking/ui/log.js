import { bookingForm, el, start } from './common.js';

const root = document.getElementById('app');
try {
  await start(async (bridge, ctx) => {
    // After a booking the dialog closes (ui.close).
    root.replaceChildren(el('h2', {}, 'Log time on ', ctx.issue.key), bookingForm(bridge, ctx, () => bridge.close()));
  });
} catch (e) {
  root.textContent = e.message;
}
