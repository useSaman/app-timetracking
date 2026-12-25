// What the app keeps: time entries, the issues it heard of, and the secret saman gave it.
// A JSON file in DATA_DIR, written atomically. Fine for a small team; swap it for a database if you grow.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = join(dir, 'data.json');
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.data = existsSync(this.file)
      ? JSON.parse(readFileSync(this.file, 'utf8'))
      : { install: null, entries: [], issues: {} };
    this.data.estimates ??= {};
  }

  save() {
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.data), { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  get install() {
    return this.data.install;
  }

  setInstall(install) {
    this.data.install = install;
    this.save();
  }

  rememberIssue(issue) {
    if (!issue?.key) return;
    this.data.issues[issue.key] = { id: issue.id, title: String(issue.title ?? '').slice(0, 200) };
    this.save();
  }

  add({ issue, issueId, workspaceId, minutes, note, date, user }) {
    const entry = {
      id: randomUUID(),
      issue,
      issueId,
      workspaceId,
      minutes,
      note,
      date,
      user: { id: user.id, name: user.displayName },
      createdAt: new Date().toISOString(),
    };
    this.data.entries.push(entry);
    this.save();
    return entry;
  }

  remove(id) {
    this.data.entries = this.data.entries.filter((e) => e.id !== id);
    this.save();
  }

  /** `{original, remaining}` in minutes, each possibly null. */
  estimate(issueId) {
    return this.data.estimates[issueId] ?? { original: null, remaining: null };
  }

  setEstimate(issueId, estimate) {
    this.data.estimates[issueId] = estimate;
    this.save();
  }

  /** Work was booked: what remains shrinks by it, unless the person said what is left. */
  spend(issueId, minutes, remaining) {
    const e = this.estimate(issueId);
    if (remaining !== null) this.setEstimate(issueId, { ...e, remaining });
    else if (e.remaining !== null) this.setEstimate(issueId, { ...e, remaining: Math.max(e.remaining - minutes, 0) });
  }

  giveBack(issueId, minutes) {
    const e = this.estimate(issueId);
    if (e.remaining !== null) this.setEstimate(issueId, { ...e, remaining: e.remaining + minutes });
  }

  entries(filter) {
    return this.data.entries.filter(filter).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }
}
