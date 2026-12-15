// Shared helpers for build.mjs and verify.mjs. No dependencies besides ajv.
import { createHash, createPublicKey } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

export const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

/** Where the schemas of work-extension-sdk are. Override with WORK_EXT_SCHEMAS (CI checks the SDK out). */
export const schemaDir = resolve(
  process.env.WORK_EXT_SCHEMAS ?? join(root, '..', 'work-extension-sdk', 'schemas'),
);

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function validator(name) {
  const Ajv = require('ajv');
  const addFormats = require('ajv-formats');
  const ajv = new (Ajv.default ?? Ajv)({ allErrors: true, strict: false });
  (addFormats.default ?? addFormats)(ajv);
  const file = join(schemaDir, `${name}.schema.json`);
  if (!existsSync(file)) {
    throw new Error(`Schema not found: ${file}. Check out work-extension-sdk next to this repository or set WORK_EXT_SCHEMAS.`);
  }
  const validate = ajv.compile(readJson(file));
  return (data, what) => {
    if (!validate(data)) {
      const lines = validate.errors.map((e) => `  ${e.instancePath || '/'} ${e.message}`);
      throw new Error(`${what} is not valid:\n${lines.join('\n')}`);
    }
  };
}

export const sha256 = (buf) => createHash('sha256').update(buf).digest('hex');

/** The bytes that are signed; see work-extension-sdk docs/signing.md. */
export const statement = (id, version, hash) =>
  Buffer.from(`work-ext-v1\n${id}\n${version}\n${hash}\n`, 'utf8');

/** Raw 32-byte Ed25519 public key as base64. */
export function rawPublicKey(keyObject) {
  const der = createPublicKey(keyObject).export({ type: 'spki', format: 'der' });
  return der.subarray(der.length - 32).toString('base64');
}

export function publicKeyFromRaw(b64) {
  const prefix = Buffer.from('302a300506032b6570032100', 'hex');
  return createPublicKey({ key: Buffer.concat([prefix, Buffer.from(b64, 'base64')]), format: 'der', type: 'spki' });
}

/** manifest.json of a package, read without unpacking it to disk. */
export function manifestOf(packagePath) {
  for (const name of ['manifest.json', './manifest.json']) {
    try {
      const out = execFileSync('tar', ['-xzOf', packagePath, name], { stdio: ['ignore', 'pipe', 'ignore'] });
      return JSON.parse(out.toString('utf8'));
    } catch {
      /* try the next spelling */
    }
  }
  throw new Error(`No manifest.json in ${packagePath}`);
}
