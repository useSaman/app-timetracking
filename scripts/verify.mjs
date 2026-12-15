// Checks repository.json the way an instance would: schema, size, hash, signature, manifest match, revocation.
import { verify } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { manifestOf, publicKeyFromRaw, readJson, root, sha256, statement, validator } from './lib.mjs';

const index = readJson(join(root, 'repository.json'));
validator('repository')(index, 'repository.json');
const checkManifest = validator('manifest');
const keys = new Map(index.keys.map((k) => [k.id, publicKeyFromRaw(k.publicKey)]));
const revoked = new Set((index.revoked ?? []).map((r) => r.sha256));
let failures = 0;
const fail = (msg) => { failures += 1; console.error(`FAIL ${msg}`); };

for (const ext of index.extensions) {
  for (const r of ext.releases) {
    const label = `${ext.id}@${r.version}`;
    const path = join(root, r.url);
    let bytes;
    try { bytes = readFileSync(path); } catch { fail(`${label}: ${r.url} is missing`); continue; }
    if (statSync(path).size !== r.size) fail(`${label}: size differs`);
    const hash = sha256(bytes);
    if (hash !== r.sha256) { fail(`${label}: sha256 differs`); continue; }
    const key = keys.get(r.signature.keyId);
    if (!key) { fail(`${label}: unknown key ${r.signature.keyId}`); continue; }
    if (!verify(null, statement(ext.id, r.version, hash), key, Buffer.from(r.signature.value, 'base64'))) {
      fail(`${label}: signature does not verify`);
      continue;
    }
    try {
      const m = manifestOf(path);
      checkManifest(m, `${label} manifest`);
      if (m.id !== ext.id || m.version !== r.version) fail(`${label}: manifest says ${m.id}@${m.version}`);
    } catch (e) { fail(`${label}: ${e.message}`); continue; }
    if (revoked.has(hash)) console.warn(`note ${label} is revoked`);
    console.log(`ok   ${label}`);
  }
}
if (failures) { console.error(`${failures} problem(s)`); process.exit(1); }
console.log('repository is consistent');
