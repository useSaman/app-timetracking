// Client side of the work bridge, protocol 1. See docs/bridge.md.
// No dependencies. Copy this file into your package (for example ui/bridge.js); a package must carry its own code.

export const PROTOCOL = 1;
const REQUEST_TIMEOUT_MS = 30_000;
const CONNECT_TIMEOUT_MS = 10_000;

export class BridgeError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BridgeError';
    this.code = code;
  }
}

/**
 * Connects to the host. Resolves with the bridge once the host answered.
 * `win` is the page's window; tests pass a stand-in.
 */
export function connect({ win = globalThis, timeoutMs = CONNECT_TIMEOUT_MS } = {}) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      win.removeEventListener('message', onHello);
      reject(new BridgeError('timeout', 'The host did not answer'));
    }, timeoutMs);

    function onHello(event) {
      const m = event.data;
      // Only the page's parent may open the channel, and only with a port.
      if (event.source !== win.parent || !m || m.saman !== 'hello' || !event.ports?.[0]) return;
      if (m.protocol !== PROTOCOL) {
        clearTimeout(timer);
        win.removeEventListener('message', onHello);
        reject(new BridgeError('unsupported', `Host speaks protocol ${m.protocol}, this page protocol ${PROTOCOL}`));
        return;
      }
      clearTimeout(timer);
      win.removeEventListener('message', onHello);
      resolve(new Bridge(event.ports[0], m.capabilities ?? []));
    }

    win.addEventListener('message', onHello);
    win.parent.postMessage({ saman: 'load' }, '*');
  });
}

export class Bridge {
  #port;
  #next = 0;
  #pending = new Map();
  #handlers = new Map();
  capabilities;

  constructor(port, capabilities) {
    this.#port = port;
    this.capabilities = capabilities;
    port.onmessage = (e) => this.#receive(e.data);
    port.start?.();
  }

  #receive(m) {
    if (!m || typeof m !== 'object') return;
    if (typeof m.id === 'number') {
      const p = this.#pending.get(m.id);
      if (!p) return;
      this.#pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new BridgeError(m.error.code ?? 'internal', m.error.message ?? ''));
      else p.resolve(m.result);
    } else if (typeof m.event === 'string') {
      for (const fn of this.#handlers.get(m.event) ?? []) fn(m.data);
    }
  }

  /** Sends a request and resolves with its result. */
  call(method, params = {}, { timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.#next;
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new BridgeError('timeout', `${method} timed out`));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      this.#port.postMessage({ id, method, params });
    });
  }

  /** A notification: no answer. */
  notify(method, params = {}) {
    this.#port.postMessage({ method, params });
  }

  /** Listens for a host event; returns a function that stops listening. */
  on(event, fn) {
    const set = this.#handlers.get(event) ?? new Set();
    set.add(fn);
    this.#handlers.set(event, set);
    return () => set.delete(fn);
  }

  /** Tells the host the page is ready. Call it once the page shows something. */
  ready() {
    this.notify('ready');
  }

  context = () => this.call('context.get');
  resize = (height) => this.call('ui.resize', { height });
  toast = (kind, message) => this.call('ui.toast', { kind, message });
  navigate = (to) => this.call('ui.navigate', { to });
  close = () => this.call('ui.close');
  storage = {
    get: (key, scope) => this.call('storage.get', { key, scope }),
    set: (key, scope, value, ifVersion) => this.call('storage.set', { key, scope, value, ifVersion }),
    delete: (key, scope, ifVersion) => this.call('storage.delete', { key, scope, ifVersion }),
    list: (scope, opts = {}) => this.call('storage.list', { scope, ...opts }),
  };
  /** Calls saman's REST API as the acting person, within the app's scopes. */
  api = (method, path, { query, body } = {}) => this.call('api.request', { method, path, query, body });
  /** Calls the app's own back end (HTTP or WASM). */
  app = (method, path, { query, body } = {}) => this.call('app.call', { method, path, query, body });
}
