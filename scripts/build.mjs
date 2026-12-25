// Packs every app in apps/, signs new releases and rewrites repository.json.
//
//   SAMAN_EXT_SIGNING_KEY="$(cat my-key.pem)" npm run build
//
// A (id, version) that is already in repository.json is never rebuilt: releases are immutable.
// To ship a change, raise "version" in the app's manifest.json.
import { createPrivateKey, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { rawPublicKey, readJson, root, sha256, statement, validator } from './lib.mjs';

const pem = process.env.SAMAN_EXT_SIGNING_KEY
  ?? (process.env.SAMAN_EXT_SIGNING_KEY_FILE && readFileSync(process.env.SAMAN_EXT_SIGNING_KEY_FILE, 'utf8'));
if (!pem) {
  console.error('Set SAMAN_EXT_SIGNING_KEY (PEM text) or SAMAN_EXT_SIGNING_KEY_FILE (path). Never commit the key.');
  process.exit(1);
}
const privateKey = createPrivateKey(pem);

const config = readJson(join(root, 'repository.config.json'));
const key = config.keys.find((k) => k.status === 'active');
if (!key) throw new Error('repository.config.json needs an active key');
if (rawPublicKey(privateKey) !== key.publicKey) {
  throw new Error(`The signing key does not match the public key of "${key.id}" in repository.config.json`);
}

const checkManifest = validator('manifest');
const checkIndex = validator('repository');

const indexPath = join(root, 'repository.json');
const previous = existsSync(indexPath) ? readJson(indexPath) : { extensions: [] };
const known = new Map(previous.extensions.map((e) => [e.id, e]));
let changed = false;

mkdirSync(join(root, 'releases'), { recursive: true });
const extensions = new Map();

for (const dir of readdirSync(join(root, 'apps')).sort()) {
  const appDir = join(root, 'apps', dir);
  if (!statSync(appDir).isDirectory()) continue;
  const manifest = readJson(join(appDir, 'manifest.json'));
  checkManifest(manifest, `apps/${dir}/manifest.json`);

  const entry = known.get(manifest.id) ?? { releases: [] };
  const releases = [...entry.releases];

  if (!releases.some((r) => r.version === manifest.version)) {
    const file = `${manifest.id}-${manifest.version}.samanext`;
    const out = join(root, 'releases', file);
    // COPYFILE_DISABLE keeps macOS from adding ._ files to the archive.
    execFileSync('tar', ['-czf', out, '-C', appDir, '--exclude', '.DS_Store', '.'], {
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    const bytes = readFileSync(out);
    const hash = sha256(bytes);
    const signature = sign(null, statement(manifest.id, manifest.version, hash), privateKey).toString('base64');
    releases.push({
      version: manifest.version,
      channel: manifest.version.includes('-') ? 'beta' : 'stable',
      url: `releases/${file}`,
      sha256: hash,
      size: bytes.length,
      signature: { keyId: key.id, value: signature },
      published: new Date().toISOString(),
      compatibility: manifest.compatibility.saman,
      scopes: (manifest.scopes ?? []).map((s) => s.scope),
    });
    changed = true;
    console.log(`built ${file}`);
  }

  releases.sort((a, b) => b.published.localeCompare(a.published));
  extensions.set(manifest.id, {
    id: manifest.id,
    name: manifest.name,
    summary: typeof manifest.description === 'string' ? manifest.description : manifest.description.en,
    ...(manifest.icon ? { icon: `apps/${dir}/${manifest.icon}` } : {}),
    ...(manifest.categories ? { categories: manifest.categories } : {}),
    releases,
  });
}

const index = {
  $schema: 'https://usesaman.github.io/extension-sdk/schemas/repository.schema.json',
  schemaVersion: 1,
  id: config.id,
  name: config.name,
  ...(config.description ? { description: config.description } : {}),
  ...(config.homepage ? { homepage: config.homepage } : {}),
  maintainer: config.maintainer,
  updated: changed || !previous.updated ? new Date().toISOString() : previous.updated,
  keys: config.keys,
  extensions: [...extensions.values()],
  revoked: config.revoked ?? [],
};
checkIndex(index, 'repository.json');
writeFileSync(indexPath, `${JSON.stringify(index, null, 2)}\n`);
console.log(changed ? 'repository.json updated' : 'nothing new to build');
