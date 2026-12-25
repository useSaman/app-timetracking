import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.mjs';
import { sign, verifyImport } from '../server/signature.mjs';
import { Store } from '../server/store.mjs';
import { importSaman } from '../scripts/import-saman.mjs';

// Keys are made for each run; nothing secret is written down here.
const secret = randomBytes(32).toString('hex');
const installation = randomUUID();
const importSecret = randomBytes(16).toString('hex');
const ada = { id: randomUUID(), displayName: 'Ada' };
const bob = { id: randomUUID(), displayName: 'Bob' };

let dir, base, server;

/** A request as saman makes it: signed POST. */
async function work(path, body, { as = secret, install = installation, event } = {}) {
  const raw = JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000);
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-saman-install': install, 'x-saman-timestamp': String(ts), 'x-saman-signature': sign(as, ts, raw), ...(event ? { 'x-saman-event': event } : {}) },
    body: raw,
  });
  return { status: res.status, body: await res.json() };
}
const call = (path, method, user, extra = {}) => work(`/ui${path}`, { event: 'call', method, user, ...extra });

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'tt-'));
  ({ server } = createApp({ dataDir: dir, importSecret }));
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server.close(); rmSync(dir, { recursive: true, force: true }); });

describe('connecting', () => {
  it('refuses everything before saman has handed over the secret', async () => {
    assert.equal((await call('/sheet', 'GET', ada)).status, 401);
  });

  it('takes the secret from a call signed with it, and only that', async () => {
    const body = { event: 'installed', installation, secret, workUrl: 'https://saman.example' };
    assert.equal((await work('/work/installed', body, { as: randomBytes(32).toString('hex') })).status, 401);
    assert.equal((await work('/work/installed', { ...body, secret: 'short' })).status, 400);
    assert.equal((await work('/work/installed', body)).status, 200);
  });

  it('is not taken over by another installation without the secret it holds', async () => {
    const other = randomBytes(32).toString('hex');
    const r = await work('/work/installed', { event: 'installed', installation: randomUUID(), secret: other, workUrl: 'https://evil.example' }, { as: other });
    assert.equal(r.status, 403);
    // and requests for the old installation still work
    assert.equal((await call('/sheet', 'GET', ada)).status, 200);
  });

  it('refuses a bad signature, an old one, a wrong installation and a wrong verb', async () => {
    assert.equal((await call('/sheet', 'GET', ada, {})).status, 200);
    assert.equal((await work('/ui/sheet', { event: 'call', method: 'GET', user: ada }, { as: randomBytes(32).toString('hex') })).status, 401);
    assert.equal((await work('/ui/sheet', { event: 'call', method: 'GET', user: ada }, { install: randomUUID() })).status, 401);
    const raw = '{"event":"call","method":"GET","user":{"id":"x"}}';
    const old = Math.floor(Date.now() / 1000) - 3600;
    const res = await fetch(`${base}/ui/sheet`, { method: 'POST', headers: { 'x-saman-install': installation, 'x-saman-timestamp': String(old), 'x-saman-signature': sign(secret, old, raw) }, body: raw });
    assert.equal(res.status, 401);
    assert.equal((await fetch(`${base}/ui/sheet`)).status, 405);
  });
});

const board = { id: randomUUID(), key: 'WORK' };
const issue = (n, id = randomUUID()) => ({ id, key: `WORK-${n}` });
const at = (i, can = { write: true, admin: false }) => ({ context: { issue: i, workspace: board, can } });
const one = issue(1);
const two = issue(2);
const admin = { write: true, admin: true };
const reader = { write: false, admin: false };

describe('time entries', () => {
  it('books, lists and totals per issue', async () => {
    const a = await call('/entries', 'POST', ada, { ...at(one), body: { minutes: 90, note: 'design' } });
    assert.equal(a.status, 201);
    assert.equal(a.body.entry.user.name, 'Ada');
    await call('/entries', 'POST', bob, { ...at(one), body: { minutes: 30 } });
    const list = await call('/entries', 'GET', ada, at(one));
    assert.equal(list.body.total, 120);
    assert.equal(list.body.mine, 90);
    assert.equal(list.body.entries.length, 2);
  });

  it('decides access by what saman checked, never by what the page says', async () => {
    for (const [path, method] of [['/entries', 'GET'], ['/entries', 'POST'], ['/estimate', 'PUT'], ['/report', 'GET']]) {
      const r = await call(path, method, bob, { query: { issue: one.key, project: 'WORK' }, body: { issue: one.key, minutes: 5 } });
      assert.equal(r.status, 403, `${method} ${path}`);
    }
    // The page names another issue: the booking still goes where saman says the page is.
    const r = await call('/entries', 'POST', bob, { ...at(two), body: { issue: one.key, minutes: 5 } });
    assert.equal(r.body.entry.issue, two.key);
    assert.equal((await call('/entries', 'GET', ada, at(one))).body.total, 120);
  });

  it('lets a reader look and nothing else', async () => {
    assert.equal((await call('/entries', 'GET', bob, at(one, reader))).status, 200);
    assert.equal((await call('/entries', 'POST', bob, { ...at(one, reader), body: { minutes: 5 } })).status, 403);
    assert.equal((await call('/estimate', 'PUT', bob, { ...at(one, reader), body: { original: 5 } })).status, 403);
  });

  it('refuses what is not a booking', async () => {
    for (const body of [null, {}, { minutes: 0 }, { minutes: 1.5 }, { minutes: 10_081 }, { minutes: 5, note: 'x'.repeat(1001) }, { minutes: 5, date: '2026-13-45' }, { minutes: 5, remaining: -1 }]) {
      assert.equal((await call('/entries', 'POST', ada, { ...at(one), body })).status, 400, JSON.stringify(body));
    }
  });

  it('keeps an estimate: work shrinks what remains, deleting gives it back', async () => {
    const i = issue(3);
    await call('/estimate', 'PUT', ada, { ...at(i), body: { original: 480, remaining: 480 } });
    const a = await call('/entries', 'POST', ada, { ...at(i), body: { minutes: 60 } });
    assert.deepEqual(a.body.estimate, { original: 480, remaining: 420 });
    const b = await call('/entries', 'POST', ada, { ...at(i), body: { minutes: 60, remaining: 100 } });
    assert.equal(b.body.estimate.remaining, 100);
    const c = await call(`/entries/${a.body.entry.id}`, 'DELETE', ada, at(i));
    assert.equal(c.body.estimate.remaining, 160);
    assert.equal((await call('/estimate', 'PUT', ada, { ...at(i), body: { original: 600_001 } })).status, 400);
  });

  it('lets a person delete their own bookings, and an administrator anybody’s', async () => {
    const mine = (await call('/entries', 'POST', ada, { ...at(two), body: { minutes: 10 } })).body.entry;
    assert.equal((await call(`/entries/${mine.id}`, 'DELETE', bob, at(two))).status, 404);
    // Not from the page of another issue either.
    assert.equal((await call(`/entries/${mine.id}`, 'DELETE', ada, at(one))).status, 404);
    assert.equal((await call(`/entries/${mine.id}`, 'DELETE', bob, at(two, admin))).status, 200);
  });

  it('shows my timesheet, and the report only to administrators', async () => {
    assert.equal((await work('/work/events', { event: 'issue.created', issue: { id: one.id, key: one.key, title: 'Design the thing' } })).status, 200);
    const sheet = await call('/sheet', 'GET', ada);
    assert.equal(sheet.body.total, 150);
    assert.ok(sheet.body.entries.some((e) => e.title === 'Design the thing'));
    const page = { context: { workspace: board, can: admin } };
    assert.equal((await call('/report', 'GET', ada, { context: { workspace: board, can: { write: true, admin: false } } })).status, 403);
    const report = await call('/report', 'GET', ada, page);
    assert.equal(report.body.people.Bob, 35);
    assert.equal(report.body.total, report.body.issues.reduce((n, i) => n + i.minutes, 0));
    const other = { context: { workspace: { id: randomUUID(), key: 'WORK' }, can: admin } };
    assert.equal((await call('/report', 'GET', ada, other)).body.total, 0, 'another board with the same key');
  });
});

describe('taking over what Saman held', () => {
  it('adds every booking once and keeps the estimates', () => {
    const store = new Store(mkdtempSync(join(tmpdir(), 'tt-import-')));
    const row = { id: randomUUID(), issue: 'WORK-9', issueId: randomUUID(), workspaceId: board.id, title: 'Old', minutes: 45, note: '', date: '2026-01-02', userId: null, userName: null, createdAt: '2026-01-02T10:00:00Z' };
    const dump = { entries: [row], estimates: [{ issueId: row.issueId, original: 60, remaining: 15 }] };
    assert.deepEqual(importSaman(store, dump), { added: 1, skipped: 0 });
    assert.deepEqual(importSaman(store, dump), { added: 0, skipped: 1 });
    assert.equal(store.data.entries[0].user.name, 'Deleted user');
    assert.deepEqual(store.estimate(row.issueId), { original: 60, remaining: 15 });
    rmSync(store.dir, { recursive: true, force: true });
  });
});

describe('the import endpoint', () => {
  const hook = (body, signature) => work('/hooks/import', { event: 'hook', endpoint: 'import', headers: signature ? { 'x-webhook-signature': signature } : {}, body, bodyEncoding: 'utf8' });
  const sigOf = (b) => createHmac('sha256', importSecret).update(b).digest('hex');

  it('takes a booking from a sender that signed it', async () => {
    const b = JSON.stringify({ issue: 'WORK-77', user: 'Carol', minutes: 45, note: 'imported' });
    assert.equal((await hook(b, sigOf(b))).status, 200);
    const r = await call('/entries', 'GET', ada, at(issue(77)));
    assert.equal(r.body.entries[0].user.name, 'Carol');
  });

  it('refuses a missing or wrong signature, however well it came through saman', async () => {
    const b = JSON.stringify({ issue: 'WORK-77', user: 'Mallory', minutes: 45 });
    assert.equal((await hook(b)).status, 401);
    assert.equal((await hook(b, sigOf(b + ' '))).status, 401);
    assert.equal((await call('/entries', 'GET', ada, at(issue(77)))).body.entries.length, 1);
  });

  it('refuses everything when no secret is set', () => {
    const b = '{"issue":"WORK-77","user":"X","minutes":5}';
    const sig = createHmac('sha256', '').update(b).digest('hex');
    assert.equal(verifyImport(undefined, sig, b), false);
    assert.equal(verifyImport('', sig, b), false);
  });
});
