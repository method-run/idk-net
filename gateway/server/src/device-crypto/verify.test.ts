import { describe, it, expect } from 'vitest';
import crypto from 'node:crypto';
import { verifyDeviceSignature, deviceSigningString, isFreshTimestamp } from './verify.js';

/**
 * Generate a P-256 keypair and sign a message the same way the PWA will:
 * SHA-256 hash + IEEE P1363 signature format (raw r||s, not DER).
 */
function makeTestKeyAndSigner() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const publicKeyJwk = JSON.stringify(publicKey.export({ format: 'jwk' }));

  function signString(s: string): string {
    const sig = crypto.sign('sha256', Buffer.from(s, 'utf-8'), {
      key: privateKey,
      dsaEncoding: 'ieee-p1363',
    });

    return sig.toString('hex');
  }

  return { publicKeyJwk, signString };
}

describe('deviceSigningString', () => {
  it('canonicalizes method to upper-case', () => {
    const s = deviceSigningString('post', '/x', 123, null);
    expect(s).toBe('POST\n/x\n123\n');
  });

  it('hashes the body when present', () => {
    const s = deviceSigningString('POST', '/x', 123, '{"a":1}');
    const expected = `POST\n/x\n123\n${crypto.createHash('sha256').update('{"a":1}').digest('hex')}`;
    expect(s).toBe(expected);
  });

  it('empty body hash when body is null', () => {
    expect(deviceSigningString('GET', '/x', 1, null).endsWith('\n')).toBe(true);
  });
});

describe('verifyDeviceSignature', () => {
  it('verifies a correctly-signed request', () => {
    const { publicKeyJwk, signString } = makeTestKeyAndSigner();
    const ts = Date.now();
    const sig = signString(deviceSigningString('POST', '/device-rpc/login', ts, null));

    const r = verifyDeviceSignature({
      publicKeyJwk,
      method: 'POST',
      path: '/device-rpc/login',
      ts,
      body: null,
      signatureHex: sig,
    });
    expect(r.ok).toBe(true);
  });

  it('verifies signed request with body', () => {
    const { publicKeyJwk, signString } = makeTestKeyAndSigner();
    const ts = Date.now();
    const body = JSON.stringify({ peerContactCard: { ok: true } });
    const sig = signString(deviceSigningString('POST', '/device-rpc/peer-invite', ts, body));

    const r = verifyDeviceSignature({
      publicKeyJwk,
      method: 'POST',
      path: '/device-rpc/peer-invite',
      ts,
      body,
      signatureHex: sig,
    });
    expect(r.ok).toBe(true);
  });

  it('rejects when body differs from what was signed', () => {
    const { publicKeyJwk, signString } = makeTestKeyAndSigner();
    const ts = Date.now();
    const signedBody = JSON.stringify({ peerContactCard: { ok: true } });
    const sig = signString(deviceSigningString('POST', '/device-rpc/peer-invite', ts, signedBody));

    const tamperedBody = JSON.stringify({ peerContactCard: { ok: false } });
    const r = verifyDeviceSignature({
      publicKeyJwk,
      method: 'POST',
      path: '/device-rpc/peer-invite',
      ts,
      body: tamperedBody,
      signatureHex: sig,
    });
    expect(r.ok).toBe(false);
  });

  it('rejects when timestamp differs from what was signed', () => {
    const { publicKeyJwk, signString } = makeTestKeyAndSigner();
    const ts = Date.now();
    const sig = signString(deviceSigningString('POST', '/x', ts, null));

    const r = verifyDeviceSignature({
      publicKeyJwk,
      method: 'POST',
      path: '/x',
      ts: ts + 1,
      body: null,
      signatureHex: sig,
    });
    expect(r.ok).toBe(false);
  });

  it('rejects when path differs', () => {
    const { publicKeyJwk, signString } = makeTestKeyAndSigner();
    const ts = Date.now();
    const sig = signString(deviceSigningString('POST', '/legit', ts, null));

    const r = verifyDeviceSignature({
      publicKeyJwk,
      method: 'POST',
      path: '/different',
      ts,
      body: null,
      signatureHex: sig,
    });
    expect(r.ok).toBe(false);
  });

  it('rejects malformed JWK', () => {
    const r = verifyDeviceSignature({
      publicKeyJwk: 'not-json',
      method: 'POST',
      path: '/x',
      ts: 1,
      body: null,
      signatureHex: 'aa',
    });
    expect(r.ok).toBe(false);

    if (!r.ok) expect(r.reason).toMatch(/public key/i);
  });

  it('rejects key from a different device', () => {
    const a = makeTestKeyAndSigner();
    const b = makeTestKeyAndSigner();
    const ts = Date.now();
    const sig = a.signString(deviceSigningString('POST', '/x', ts, null));

    // Try to verify A's signature with B's public key.
    const r = verifyDeviceSignature({
      publicKeyJwk: b.publicKeyJwk,
      method: 'POST',
      path: '/x',
      ts,
      body: null,
      signatureHex: sig,
    });
    expect(r.ok).toBe(false);
  });
});

describe('isFreshTimestamp', () => {
  it('accepts current time', () => {
    expect(isFreshTimestamp(Date.now())).toBe(true);
  });

  it('accepts 4 minutes old', () => {
    expect(isFreshTimestamp(Date.now() - 4 * 60 * 1000)).toBe(true);
  });

  it('rejects 6 minutes old', () => {
    expect(isFreshTimestamp(Date.now() - 6 * 60 * 1000)).toBe(false);
  });

  it('accepts small clock skew (20s into the future)', () => {
    expect(isFreshTimestamp(Date.now() + 20_000)).toBe(true);
  });

  it('rejects 60s into the future', () => {
    expect(isFreshTimestamp(Date.now() + 60_000)).toBe(false);
  });
});
