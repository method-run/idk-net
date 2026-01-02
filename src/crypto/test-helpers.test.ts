import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  createTestIdentity,
  createExpiredSignature,
  createFutureSignature,
  createImpersonationSignature,
  createPathMismatchSignature,
} from './test-helpers';
import { verifySignature } from './verification';

describe('createTestIdentity', () => {
  it('creates a valid test identity', async () => {
    const identity = await createTestIdentity();
    expect(identity.privateKey).toBeInstanceOf(Uint8Array);
    expect(identity.privateKey.length).toBe(64);
    expect(identity.publicKeyRaw).toBeInstanceOf(Uint8Array);
    expect(identity.publicKeyRaw.length).toBe(32);
    expect(identity.publicKey).toMatch(/^ed25519:/);
  });

  it('creates unique identities each time', async () => {
    const identity1 = await createTestIdentity();
    const identity2 = await createTestIdentity();
    expect(identity1.publicKey).not.toBe(identity2.publicKey);
  });
});

describe('createExpiredSignature', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates signature that fails timestamp validation', async () => {
    const identity = await createTestIdentity();
    const headers = await createExpiredSignature('POST', '/test', '{"message":"Hello"}', identity);

    const result = await verifySignature(
      'POST',
      '/test',
      '{"message":"Hello"}',
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result.valid).toBe(false);
    expect(result.reason).toBe('timestamp_expired');
  });

  it('uses custom expiration time', async () => {
    const identity = await createTestIdentity();

    // 2 minutes ago - within default 5 minute window
    const recentHeaders = await createExpiredSignature('POST', '/test', null, identity, 120);

    const recentResult = await verifySignature(
      'POST',
      '/test',
      null,
      recentHeaders['X-IDK-Signature'],
      recentHeaders['X-IDK-PublicKey']
    );

    expect(recentResult.valid).toBe(true);

    // 10 minutes ago - outside default 5 minute window
    const oldHeaders = await createExpiredSignature('POST', '/test', null, identity, 600);

    const oldResult = await verifySignature(
      'POST',
      '/test',
      null,
      oldHeaders['X-IDK-Signature'],
      oldHeaders['X-IDK-PublicKey']
    );

    expect(oldResult.valid).toBe(false);
    expect(oldResult.reason).toBe('timestamp_expired');
  });
});

describe('createFutureSignature', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates signature that fails future timestamp validation', async () => {
    const identity = await createTestIdentity();
    const headers = await createFutureSignature('POST', '/test', null, identity);

    const result = await verifySignature(
      'POST',
      '/test',
      null,
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result.valid).toBe(false);
    expect(result.reason).toBe('timestamp_future');
  });
});

describe('createImpersonationSignature', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates signature that fails verification (wrong key)', async () => {
    const realIdentity = await createTestIdentity();
    const fakeIdentity = await createTestIdentity();

    const headers = await createImpersonationSignature(
      'POST',
      '/test',
      '{"message":"Hello"}',
      realIdentity,
      fakeIdentity.publicKey
    );

    // Signature was made with realIdentity but claims to be fakeIdentity
    expect(headers['X-IDK-PublicKey']).toBe(fakeIdentity.publicKey);

    const result = await verifySignature(
      'POST',
      '/test',
      '{"message":"Hello"}',
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result.valid).toBe(false);
    expect(result.reason).toBe('signature_invalid');
  });
});

describe('createPathMismatchSignature', () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('creates signature that fails when used with different path', async () => {
    const identity = await createTestIdentity();

    // Sign for /guestbook
    const headers = await createPathMismatchSignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      identity
    );

    // Verify for /admin (different path)
    const result = await verifySignature(
      'POST',
      '/admin',
      '{"message":"Hello"}',
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result.valid).toBe(false);
    expect(result.reason).toBe('signature_invalid');
  });

  it('succeeds when used with matching path', async () => {
    const identity = await createTestIdentity();

    const headers = await createPathMismatchSignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      identity
    );

    // Verify for same path
    const result = await verifySignature(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      headers['X-IDK-Signature'],
      headers['X-IDK-PublicKey']
    );

    expect(result.valid).toBe(true);
  });
});
