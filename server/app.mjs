// The server of the time tracking app. saman calls it; nobody else may (every request is signed).
//
//   /work/installed   saman hands over the signing secret (once, when an administrator connects the app)
//   /work/events      issue events, kept so reports can show titles
//   /ui/*             what the pages ask through bridge.app(...): entries, the timesheet, the report
//   /hooks/import     an outside service posts time entries (signed with IMPORT_SECRET)
import { createServer } from 'node:http';
import { Store } from './store.mjs';
import { verifyImport, verifyWork } from './signature.mjs';

const MAX_BODY = 1024 * 1024;
const KEY = /^[A-Z][A-Z0-9]{0,9}-\d{1,9}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const today = () => new Date().toISOString().slice(0, 10);

const json = (res, status, body) => {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('too large'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// The limits of the time tracking that was built into Saman, so that its bookings fit.
const MAX_MINUTES = 10_080;
const MAX_ESTIMATE = 600_000;
const MAX_NOTE = 1000;

const isMinutes = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** `{minutes, note, date, remaining}` as sent, or an error text. */
export function checkEntry(b) {
  if (!b || typeof b !== 'object') return { error: 'a body is needed' };
  if (!isMinutes(b.minutes, 1, MAX_MINUTES)) return { error: `minutes must be 1 to ${MAX_MINUTES}` };
  const note = b.note == null ? '' : b.note;
  if (typeof note !== 'string' || note.length > MAX_NOTE) return { error: `note is at most ${MAX_NOTE} characters` };
  const date = b.date || today();
  if (typeof date !== 'string' || !DATE.test(date) || Number.isNaN(Date.parse(date))) return { error: 'date must be YYYY-MM-DD' };
  const remaining = b.remaining ?? null;
  if (remaining !== null && !isMinutes(remaining, 0, MAX_ESTIMATE)) return { error: 'remaining time is out of range' };
  return { value: { minutes: b.minutes, note, date }, remaining };
}

const total = (list) => list.reduce((n, e) => n + e.minutes, 0);

export function createApp({ dataDir, importSecret = process.env.IMPORT_SECRET, workUrl = process.env.SAMAN_URL } = {}) {
  const store = new Store(dataDir);

  // ---- what saman asks --------------------------------------------------------------------------------

  function installed(headers, raw) {
    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return [400, { error: 'invalid json' }];
    }
    if (typeof body.secret !== 'string' || body.secret.length < 32 || typeof body.installation !== 'string') {
      return [400, { error: 'invalid installed call' }];
    }
    if (workUrl && body.workUrl !== workUrl) return [403, { error: 'this is not the saman instance this server serves' }];
    const have = store.install;
    // The call is signed with the secret it carries. The first one is trusted (set SAMAN_URL to limit it to
    // your instance); after that only the same installation, or a call signed with the secret we hold.
    if (!verifyWork(body.secret, headers, raw)) return [401, { error: 'bad signature' }];
    if (have && have.installation !== body.installation && !verifyWork(have.secret, headers, raw)) {
      return [403, { error: 'already connected to another installation' }];
    }
    store.setInstall({ installation: body.installation, secret: body.secret, workUrl: body.workUrl });
    return [200, { ok: true }];
  }

  function events(env) {
    if (env.issue) store.rememberIssue(env.issue);
    return [200, { ok: true }];
  }

  /**
   * What the pages ask: `env` is `{method, query, body, user, context}` as saman signed it. `query` and
   * `body` come from the page and decide nothing about access; `context` is what saman checked.
   */
  function ui(path, env) {
    const { method, query = {}, body, user, context } = env;
    if (!user?.id) return [400, { error: 'no user' }];
    if (path === '/sheet' && method === 'GET') {
      const from = DATE.test(query.from ?? '') ? query.from : '0000-01-01';
      const to = DATE.test(query.to ?? '') ? query.to : '9999-12-31';
      const entries = store.entries((e) => e.user.id === user.id && e.date >= from && e.date <= to);
      return [200, { entries: entries.map((e) => ({ ...e, title: store.data.issues[e.issue]?.title ?? null })), total: total(entries) }];
    }
    // Everything else is about an issue or a board, and saman has to have said which (0.6.0 or newer).
    const { issue, workspace, can } = context ?? {};
    if (path === '/report' && method === 'GET') {
      if (!workspace || !can?.admin) return [403, { error: 'the report is for administrators of the project' }];
      const entries = store.entries((e) => (e.workspaceId ? e.workspaceId === workspace.id : e.issue.startsWith(`${workspace.key}-`)));
      const people = {};
      const issues = {};
      for (const e of entries) {
        people[e.user.name] = (people[e.user.name] ?? 0) + e.minutes;
        issues[e.issue] ??= { key: e.issue, title: store.data.issues[e.issue]?.title ?? null, minutes: 0 };
        issues[e.issue].minutes += e.minutes;
      }
      return [200, { total: total(entries), people, issues: Object.values(issues).sort((a, b) => b.minutes - a.minutes) }];
    }
    if (!issue) return [403, { error: 'no issue: this needs Saman 0.6.0 or newer' }];
    // Bookings that came in from another system know only the key.
    const here = (e) => (e.issueId ? e.issueId === issue.id : e.issue === issue.key);
    const state = () => {
      const entries = store.entries(here);
      return {
        entries,
        total: total(entries),
        mine: total(entries.filter((e) => e.user.id === user.id)),
        estimate: store.estimate(issue.id),
        can: { write: !!can?.write, admin: !!can?.admin },
      };
    };
    if (path === '/entries' && method === 'GET') return [200, state()];
    if (!can?.write) return [403, { error: 'you may only read this issue' }];
    if (path === '/entries' && method === 'POST') {
      const r = checkEntry(body);
      if (r.error) return [400, { error: r.error }];
      const entry = store.add({ ...r.value, issue: issue.key, issueId: issue.id, workspaceId: workspace?.id, user });
      store.spend(issue.id, r.value.minutes, r.remaining);
      return [201, { entry, ...state() }];
    }
    if (path === '/estimate' && method === 'PUT') {
      const value = (v) => (v == null ? null : isMinutes(v, 0, MAX_ESTIMATE) ? v : undefined);
      const original = value(body?.original);
      const remaining = value(body?.remaining);
      if (original === undefined || remaining === undefined) return [400, { error: 'estimate is out of range' }];
      store.setEstimate(issue.id, { original, remaining });
      return [200, state()];
    }
    const del = path.match(/^\/entries\/([0-9a-f-]{36})$/);
    if (del && method === 'DELETE') {
      // Own bookings; an administrator of the project may remove anybody's.
      const entry = store.entries((e) => e.id === del[1] && here(e))[0];
      if (!entry || (entry.user.id !== user.id && !can.admin)) return [404, { error: 'not found' }];
      store.remove(entry.id);
      store.giveBack(issue.id, entry.minutes);
      return [200, state()];
    }
    return [404, { error: 'not found' }];
  }

  // ---- an outside service ------------------------------------------------------------------------------

  /** `{issue, user, minutes, note, date}` from another system. The sender signs the body with IMPORT_SECRET. */
  function importHook(env) {
    const given = env.headers?.['x-webhook-signature'];
    if (!verifyImport(importSecret, given, env.body)) return [401, { error: 'bad signature' }];
    let b;
    try {
      b = JSON.parse(env.body);
    } catch {
      return [400, { error: 'invalid json' }];
    }
    if (typeof b?.issue !== 'string' || !KEY.test(b.issue)) return [400, { error: 'issue must be a key like WORK-12' }];
    const r = checkEntry(b);
    if (r.error) return [400, { error: r.error }];
    if (typeof b.user !== 'string' || !b.user || b.user.length > 100) return [400, { error: 'user is needed' }];
    store.add({ ...r.value, issue: b.issue, issueId: store.data.issues[b.issue]?.id, user: { id: `import:${b.user}`, displayName: b.user } });
    return [200, { ok: true }];
  }

  // ---- the server ----------------------------------------------------------------------------------------

  const server = createServer(async (req, res) => {
    try {
      if (req.method !== 'POST') return json(res, 405, { error: 'POST only' });
      const raw = await readBody(req);
      const text = raw.toString('utf8');
      const url = new URL(req.url, 'http://x');
      const install = store.install;
      if (url.pathname === '/work/installed') return json(res, ...installed(req.headers, text));
      // Everything else must be signed by saman, for the installation we were connected to.
      if (!install || req.headers['x-saman-install'] !== install.installation || !verifyWork(install.secret, req.headers, text)) {
        return json(res, 401, { error: 'bad signature' });
      }
      let env;
      try {
        env = JSON.parse(text);
      } catch {
        return json(res, 400, { error: 'invalid json' });
      }
      if (url.pathname === '/work/events') return json(res, ...events(env));
      if (url.pathname === '/hooks/import' && env.event === 'hook') return json(res, ...importHook(env));
      if (url.pathname.startsWith('/ui/') && env.event === 'call') return json(res, ...ui(url.pathname.slice(3), env));
      return json(res, 404, { error: 'not found' });
    } catch (e) {
      return json(res, e.status ?? 500, { error: e.status ? e.message : 'server error' });
    }
  });

  return { server, store };
}
