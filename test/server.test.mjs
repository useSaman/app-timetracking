import assert from 'node:assert/strict';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { createApp } from '../server/app.mjs';
import { sign, verifyImport } from '../server/signature.mjs';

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

describe('time entries', () => {
  it('books, lists and totals per issue', async () => {
    const a = await call('/entries', 'POST', ada, { body: { issue: 'WORK-1', minutes: 90, note: 'design' } });
    assert.equal(a.status, 201);
    assert.equal(a.body.entry.user.name, 'Ada');
    await call('/entries', 'POST', bob, { body: { issue: 'WORK-1', minutes: 30 } });
    const list = await call('/entries', 'GET', ada, { query: { issue: 'WORK-1' } });
    assert.equal(list.body.total, 120);
    assert.equal(list.body.mine, 90);
    assert.equal(list.body.entries.length, 2);
  });

  it('refuses what is not a booking', async () => {
    for (const body of [null, {}, { issue: 'work-1', minutes: 5 }, { issue: 'WORK-1', minutes: 0 }, { issue: 'WORK-1', minutes: 1.5 }, { issue: 'WORK-1', minutes: 5000 }, { issue: 'WORK-1', minutes: 5, note: 'x'.repeat(501) }, { issue: 'WORK-1', minutes: 5, date: '2026-13-45' }]) {
      assert.equal((await call('/entries', 'POST', ada, { body })).status, 400, JSON.stringify(body));
    }
  });

  it('lets a person delete only their own bookings', async () => {
    const mine = (await call('/entries', 'POST', ada, { body: { issue: 'WORK-2', minutes: 10 } })).body.entry;
    assert.equal((await call(`/entries/${mine.id}`, 'DELETE', bob)).status, 404);
    assert.equal((await call(`/entries/${mine.id}`, 'DELETE', ada)).status, 200);
    assert.equal((await call(`/entries/${mine.id}`, 'DELETE', ada)).status, 404);
  });

  it('shows my timesheet and a report per project with titles from events', async () => {
    assert.equal((await work('/work/events', { event: 'issue.created', issue: { id: 'i1', key: 'WORK-1', title: 'Design the thing' } })).status, 200);
    const sheet = await call('/sheet', 'GET', ada);
    assert.equal(sheet.body.total, 90);
    assert.equal(sheet.body.entries[0].title, 'Design the thing');
    const report = await call('/report', 'GET', ada, { query: { project: 'WORK' } });
    assert.deepEqual(report.body.people, { Ada: 90, Bob: 30 });
    assert.equal(report.body.issues[0].title, 'Design the thing');
    assert.equal((await call('/report', 'GET', ada, { query: { project: 'work' } })).status, 400);
  });
});

describe('the import endpoint', () => {
  const hook = (body, signature) => work('/hooks/import', { event: 'hook', endpoint: 'import', headers: signature ? { 'x-webhook-signature': signature } : {}, body, bodyEncoding: 'utf8' });
  const sigOf = (b) => createHmac('sha256', importSecret).update(b).digest('hex');

  it('takes a booking from a sender that signed it', async () => {
    const b = JSON.stringify({ issue: 'WORK-3', user: 'Carol', minutes: 45, note: 'imported' });
    assert.equal((await hook(b, sigOf(b))).status, 200);
    const r = await call('/entries', 'GET', ada, { query: { issue: 'WORK-3' } });
    assert.equal(r.body.entries[0].user.name, 'Carol');
  });

  it('refuses a missing or wrong signature, however well it came through saman', async () => {
    const b = JSON.stringify({ issue: 'WORK-3', user: 'Mallory', minutes: 45 });
    assert.equal((await hook(b)).status, 401);
    assert.equal((await hook(b, sigOf(b + ' '))).status, 401);
    assert.equal((await call('/entries', 'GET', ada, { query: { issue: 'WORK-3' } })).body.entries.length, 1);
  });

  it('refuses everything when no secret is set', () => {
    const b = '{"issue":"WORK-3","user":"X","minutes":5}';
    const sig = createHmac('sha256', '').update(b).digest('hex');
    assert.equal(verifyImport(undefined, sig, b), false);
    assert.equal(verifyImport('', sig, b), false);
  });
});
