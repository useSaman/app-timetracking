// Takes over what scripts/export-saman.sql wrote. Stop the server of the app first.
//   DATA_DIR=./data node scripts/import-saman.mjs saman-time.json
// Running it again adds nothing twice.
import { readFileSync } from 'node:fs';
import { Store } from '../server/store.mjs';

export function importSaman(store, dump) {
  const have = new Set(store.data.entries.map((e) => e.id));
  let added = 0;
  for (const e of dump.entries) {
    if (have.has(e.id)) continue;
    store.data.entries.push({
      id: e.id,
      issue: e.issue,
      issueId: e.issueId,
      workspaceId: e.workspaceId,
      minutes: e.minutes,
      note: e.note,
      date: e.date,
      user: { id: e.userId, name: e.userName ?? 'Deleted user' },
      createdAt: e.createdAt,
    });
    if (e.title) store.data.issues[e.issue] ??= { id: e.issueId, title: String(e.title).slice(0, 200) };
    added += 1;
  }
  // An estimate already kept here is newer than the export.
  for (const t of dump.estimates) store.data.estimates[t.issueId] ??= { original: t.original, remaining: t.remaining };
  store.save();
  return { added, skipped: dump.entries.length - added };
}

if (import.meta.main ?? process.argv[1]?.endsWith('import-saman.mjs')) {
  const [file] = process.argv.slice(2);
  if (!file || !process.env.DATA_DIR) {
    console.error('usage: DATA_DIR=./data node scripts/import-saman.mjs saman-time.json');
    process.exit(2);
  }
  const r = importSaman(new Store(process.env.DATA_DIR), JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
  console.log(`added ${r.added} bookings, ${r.skipped} were there already`);
}
