import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { verifySignature, validateTimestamp } from './verification';
import { signRequest } from './signing';
import { generateKeyPair, formatPublicKey } from '@/identity/keys';

describe('validateTimestamp', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('accepts timestamp within window', () => {
    const now = Math.floor(Date.now() / 1000);
    expect(validateTimestamp(now)).toEqual({ valid: true });
  });

  it('accepts timestamp 4 minutes ago (within 5 minute default)', () => {
    const now = Math.floor(Date.now() / 1000);
    const fourMinutesAgo = now - 240;
    expect(validateTimestamp(fourMinutesAgo)).toEqual({ valid: true });
  });

  it('rejects timestamp 6 minutes ago (outside 5 minute default)', () => {
    const now = Math.floor(Date.now() / 1000);
    const sixMinutesAgo = now - 360;
    expect(validateTimestamp(sixMinutesAgo)).toEqual({
      valid: false,
      reason: 'expired',
    });
  });

  it('accepts timestamp 30 seconds in future (clock skew)', () => {
    const now = Math.floor(Date.now() / 1000);
    const future = now + 30;
    expect(validateTimestamp(future)).toEqual({ valid: true });
  });

  it('rejects timestamp 2 minutes in future', () => {
    const now = Math.floor(Date.now() / 1000);
    const future = now + 120;
    expect(validateTimestamp(future)).toEqual({
      valid: false,
      reason: 'future',
    });
  });

  it('respects custom time window', () => {
    const now = Math.floor(Date.now() / 1000);
    const twoMinutesAgo = now - 120;

    // Within 3-minute window
    expect(validateTimestamp(twoMinutesAgo, 180)).toEqual({ valid: true });

    // Outside 1-minute window
    expect(validateTimestamp(twoMinutesAgo, 60)).toEqual({
      valid: false,
      reason: 'expired',
    });
  });

  it('rejects invalid timestamp formats', () => {
    expect(validateTimestamp(NaN)).toEqual({
      valid: false,
      reason: 'invalid_format',
    });
    expect(validateTimestamp(Infinity)).toEqual({
      valid: false,
      reason: 'invalid_format',
    });
    expect(validateTimestamp(-1)).toEqual({
      valid: false,
      reason: 'invalid_format',
    });
  });
});

describe('verifySignature', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('verifies valid signature', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = Math.floor(Date.now() / 1000);

    const headers = await signRequest(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      privateKey,
      formattedPublicKey,
      timestamp
    );

    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result).toEqual({ valid: true, timestamp });
  });

  it('verifies GET request (null body)', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = Math.floor(Date.now() / 1000);

    const headers = await signRequest(
      'GET',
      '/entries',
      null,
      privateKey,
      formattedPublicKey,
      timestamp
    );

    const result = await verifySignature(
      'GET',
      '/entries',
      null,
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result).toEqual({ valid: true, timestamp });
  });

  it('rejects missing signature header', async () => {
    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      undefined,
      'ed25519:abc123'
    );

    expect(result).toEqual({ valid: false, reason: 'missing_header' });
  });

  it('rejects missing public key header', async () => {
    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      '1704067200:abc123',
      undefined
    );

    expect(result).toEqual({ valid: false, reason: 'missing_header' });
  });

  it('rejects invalid signature format (no colon)', async () => {
    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      'invalid-no-colon',
      'ed25519:abc123'
    );

    expect(result).toEqual({ valid: false, reason: 'invalid_format' });
  });

  it('rejects invalid timestamp in signature', async () => {
    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      'not-a-number:abc123',
      'ed25519:abc123'
    );

    expect(result).toEqual({ valid: false, reason: 'invalid_format' });
  });

  it('rejects expired signature', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const sixMinutesAgo = Math.floor(Date.now() / 1000) - 360;

    const headers = await signRequest(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      privateKey,
      formattedPublicKey,
      sixMinutesAgo
    );

    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result).toEqual({ valid: false, reason: 'timestamp_expired' });
  });

  it('rejects future signature', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const twoMinutesFuture = Math.floor(Date.now() / 1000) + 120;

    const headers = await signRequest(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      privateKey,
      formattedPublicKey,
      twoMinutesFuture
    );

    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result).toEqual({ valid: false, reason: 'timestamp_future' });
  });

  it('rejects invalid public key format', async () => {
    const timestamp = Math.floor(Date.now() / 1000);
    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      `${timestamp}:abc123`,
      'invalid-key-format'
    );

    expect(result).toEqual({ valid: false, reason: 'unknown_key_format' });
  });

  it('rejects tampered body', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = Math.floor(Date.now() / 1000);

    const headers = await signRequest(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      privateKey,
      formattedPublicKey,
      timestamp
    );

    // Verify with different body
    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Tampered!"}',
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result).toEqual({ valid: false, reason: 'signature_invalid' });
  });

  it('rejects tampered method', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = Math.floor(Date.now() / 1000);

    const headers = await signRequest(
      'POST',
      '/guestbook',
      null,
      privateKey,
      formattedPublicKey,
      timestamp
    );

    // Verify with different method
    const result = await verifySignature(
      'DELETE',
      '/guestbook',
      null,
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result).toEqual({ valid: false, reason: 'signature_invalid' });
  });

  it('rejects tampered path', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = Math.floor(Date.now() / 1000);

    const headers = await signRequest(
      'POST',
      '/guestbook',
      null,
      privateKey,
      formattedPublicKey,
      timestamp
    );

    // Verify with different path
    const result = await verifySignature(
      'POST',
      '/admin/delete-all',
      null,
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result).toEqual({ valid: false, reason: 'signature_invalid' });
  });

  it('rejects wrong public key', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = Math.floor(Date.now() / 1000);

    // Sign with one key
    const headers = await signRequest(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      privateKey,
      formattedPublicKey,
      timestamp
    );

    // Generate different key
    const { publicKey: otherPublicKey } = await generateKeyPair();
    const otherFormattedKey = formatPublicKey(otherPublicKey);

    // Verify with different public key
    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      headers['X-IDK-Signature'],
      otherFormattedKey
    );

    expect(result).toEqual({ valid: false, reason: 'signature_invalid' });
  });

  it('respects custom time window', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const twoMinutesAgo = Math.floor(Date.now() / 1000) - 120;

    const headers = await signRequest(
      'POST',
      '/guestbook',
      null,
      privateKey,
      formattedPublicKey,
      twoMinutesAgo
    );

    // Valid with 3-minute window
    const result1 = await verifySignature(
      'POST',
      '/guestbook',
      null,
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey'],
      180
    );
    expect(result1.valid).toBe(true);

    // Invalid with 1-minute window
    const result2 = await verifySignature(
      'POST',
      '/guestbook',
      null,
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey'],
      60
    );
    expect(result2).toEqual({ valid: false, reason: 'timestamp_expired' });
  });
});
