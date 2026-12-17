// Checks the ECDSA P-256 signature that a trusted device puts on each request.
//
// The installed app makes a P-256 key pair with WebCrypto, keeps the private
// key in IndexedDB where no script can copy it out, and signs each device
// request. The node checks the signature with the public key it stored at
// enrollment.
//
// Devices use P-256, not the Ed25519 that peers use, because non-extractable
// Ed25519 in WebCrypto is still uneven across browsers. P-256 works
// everywhere, and the cost is this one small module.

import crypto from 'node:crypto';

// A signed request is good for five minutes, and at most thirty seconds in the future.
export const FRESH_WINDOW_MS = 5 * 60 * 1000;
export const FUTURE_SKEW_MS = 30_000;

// Each request carries a fresh random id: 16 bytes, as 32 lowercase hex characters.
export const NONCE_PATTERN = /^[0-9a-f]{32}$/;

/**
 * Build the canonical string the client must sign: method, path, time, the
 * request's random id (nonce), and the body hash ('' for no body). The nonce
 * lets the node refuse a second use of the same request.
 *
 * @complexity O(n) where n is body length
 */
export function deviceSigningString(
  method: string,
  path: string,
  ts: number,
  nonce: string,
  body: string | null,
): string {
  const bodyHash = body ? crypto.createHash('sha256').update(body).digest('hex') : '';

  return `${method.toUpperCase()}\n${path}\n${ts}\n${nonce}\n${bodyHash}`;
}

/**
 * Verify an ECDSA P-256 signature against a JWK public key.
 * The signature is raw r||s (IEEE P1363, what WebCrypto emits), hex-encoded.
 * The signing string is built by deviceSigningString.
 *
 * @complexity O(1) for verification + O(n) for body hash
 */
export function verifyDeviceSignature(opts: {
  publicKeyJwk: string;
  method: string;
  path: string;
  ts: number;
  nonce: string;
  body: string | null;
  signatureHex: string;
}): { ok: true } | { ok: false; reason: string } {
  let pubKey: crypto.KeyObject;

  try {
    const jwk = JSON.parse(opts.publicKeyJwk);
    pubKey = crypto.createPublicKey({ key: jwk, format: 'jwk' });
  } catch (err) {
    return { ok: false, reason: `bad public key: ${(err as Error).message}` };
  }

  let sigBytes: Buffer;

  try {
    sigBytes = Buffer.from(opts.signatureHex, 'hex');
  } catch {
    return { ok: false, reason: 'bad signature hex' };
  }

  const signingString = deviceSigningString(opts.method, opts.path, opts.ts, opts.nonce, opts.body);
  // The PWA signs raw, so we choose the IEEE P1363 format (r || s, 64 bytes
  // for P-256). Node's crypto.verify defaults to DER; we pass dsaEncoding: 'ieee-p1363'
  // to match WebCrypto's output format.
  const verified = crypto.verify(
    'sha256',
    Buffer.from(signingString, 'utf-8'),
    { key: pubKey, dsaEncoding: 'ieee-p1363' },
    sigBytes,
  );

  return verified ? { ok: true } : { ok: false, reason: 'bad signature' };
}

/**
 * Reject requests whose timestamp is too far from the node's clock. A signed
 * request is good for five minutes, and at most thirty seconds in the future,
 * so a captured request cannot be replayed later. The nonce store refuses a
 * replay inside that window.
 *
 * @complexity O(1)
 */
export function isFreshTimestamp(ts: number, now: number = Date.now(), windowMs = FRESH_WINDOW_MS): boolean {
  return ts <= now + FUTURE_SKEW_MS && now - ts < windowMs;
}
