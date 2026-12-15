// Checks the signature work puts on every request (work-extension-sdk docs/signing.md):
//   X-Work-Install, X-Work-Timestamp, X-Work-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<body>">
import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_AGE_SECONDS = 5 * 60;

export function sign(secret, timestamp, body) {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.`).update(body).digest('hex')}`;
}

const same = (a, b) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** True if `headers` carry a valid, fresh signature of `body` made with `secret`. */
export function verifyWork(secret, headers, body, now = Date.now() / 1000) {
  const ts = Number(headers['x-work-timestamp']);
  const given = headers['x-work-signature'];
  if (!secret || !Number.isFinite(ts) || typeof given !== 'string') return false;
  if (Math.abs(now - ts) > MAX_AGE_SECONDS) return false;
  return same(given, sign(secret, ts, body));
}

/** The signature of an outside sender (the import endpoint): hex HMAC-SHA256 of the body. */
export function verifyImport(secret, given, body) {
  if (!secret || typeof given !== 'string') return false;
  return same(given, createHmac('sha256', secret).update(body).digest('hex'));
}
