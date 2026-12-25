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

  add({ issue, minutes, note, date, user }) {
    const entry = {
      id: randomUUID(),
      issue,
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

  /** Removes an entry of this person; false if there is none (or it is somebody else's). */
  remove(id, userId) {
    const i = this.data.entries.findIndex((e) => e.id === id && e.user.id === userId);
    if (i < 0) return false;
    this.data.entries.splice(i, 1);
    this.save();
    return true;
  }

  entries(filter) {
    return this.data.entries.filter(filter).sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));
  }
}
