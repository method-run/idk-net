import { describe, it, expect } from 'vitest';
import * as ed from '@noble/ed25519';
import { signRequest, createSignaturePayload } from './signing';
import { hashBody } from './hash';
import { generateKeyPair, formatPublicKey } from '@/identity/keys';

describe('createSignaturePayload', () => {
  it('creates payload with all components', () => {
    const payload = createSignaturePayload(1704067200, 'POST', '/guestbook/entries', 'abc123');
    expect(payload).toBe('1704067200:POST:/guestbook/entries:abc123');
  });

  it('uppercases method', () => {
    const payload = createSignaturePayload(1704067200, 'post', '/test', 'hash');
    expect(payload).toBe('1704067200:POST:/test:hash');
  });

  it('preserves path with query string', () => {
    const payload = createSignaturePayload(
      1704067200,
      'GET',
      '/entries?limit=10&offset=20',
      'hash'
    );

    expect(payload).toBe('1704067200:GET:/entries?limit=10&offset=20:hash');
  });

  it('handles root path', () => {
    const payload = createSignaturePayload(1704067200, 'GET', '/', 'hash');
    expect(payload).toBe('1704067200:GET:/:hash');
  });
});

describe('signRequest', () => {
  it('returns valid signature headers', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const headers = await signRequest(
      'POST',
      '/guestbook',
      '{"message":"Hello"}',
      privateKey,
      formattedPublicKey,
      1704067200
    );

    expect(headers['X-IDK-PublicKey']).toBe(formattedPublicKey);
    expect(headers['X-IDK-Signature']).toMatch(/^1704067200:.+$/);
  });

  it('produces verifiable signatures', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const body = '{"message":"Hello"}';
    const timestamp = 1704067200;

    const headers = await signRequest(
      'POST',
      '/guestbook',
      body,
      privateKey,
      formattedPublicKey,
      timestamp
    );

    // Extract signature from header
    const [, signatureBase64] = headers['X-IDK-Signature'].split(':');
    const signature = Buffer.from(signatureBase64, 'base64');

    // Recreate the payload that was signed
    const bodyHash = hashBody(body);
    const payload = createSignaturePayload(timestamp, 'POST', '/guestbook', bodyHash);
    const payloadBytes = new TextEncoder().encode(payload);

    // Verify the signature
    const isValid = await ed.verifyAsync(signature, payloadBytes, publicKey);
    expect(isValid).toBe(true);
  });

  it('produces deterministic signatures', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const headers1 = await signRequest(
      'POST',
      '/test',
      '{"data":1}',
      privateKey,
      formattedPublicKey,
      1704067200
    );

    const headers2 = await signRequest(
      'POST',
      '/test',
      '{"data":1}',
      privateKey,
      formattedPublicKey,
      1704067200
    );

    expect(headers1['X-IDK-Signature']).toBe(headers2['X-IDK-Signature']);
  });

  it('produces different signatures for different bodies', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = 1704067200;

    const headers1 = await signRequest(
      'POST',
      '/test',
      '{"data":1}',
      privateKey,
      formattedPublicKey,
      timestamp
    );

    const headers2 = await signRequest(
      'POST',
      '/test',
      '{"data":2}',
      privateKey,
      formattedPublicKey,
      timestamp
    );

    expect(headers1['X-IDK-Signature']).not.toBe(headers2['X-IDK-Signature']);
  });

  it('produces different signatures for different methods', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = 1704067200;

    const headers1 = await signRequest(
      'POST',
      '/test',
      null,
      privateKey,
      formattedPublicKey,
      timestamp
    );

    const headers2 = await signRequest(
      'DELETE',
      '/test',
      null,
      privateKey,
      formattedPublicKey,
      timestamp
    );

    expect(headers1['X-IDK-Signature']).not.toBe(headers2['X-IDK-Signature']);
  });

  it('produces different signatures for different paths', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = 1704067200;

    const headers1 = await signRequest(
      'GET',
      '/path1',
      null,
      privateKey,
      formattedPublicKey,
      timestamp
    );

    const headers2 = await signRequest(
      'GET',
      '/path2',
      null,
      privateKey,
      formattedPublicKey,
      timestamp
    );

    expect(headers1['X-IDK-Signature']).not.toBe(headers2['X-IDK-Signature']);
  });

  it('produces different signatures for different timestamps', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const headers1 = await signRequest(
      'GET',
      '/test',
      null,
      privateKey,
      formattedPublicKey,
      1704067200
    );

    const headers2 = await signRequest(
      'GET',
      '/test',
      null,
      privateKey,
      formattedPublicKey,
      1704067201
    );

    expect(headers1['X-IDK-Signature']).not.toBe(headers2['X-IDK-Signature']);
  });

  it('handles null body (GET requests)', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const headers = await signRequest(
      'GET',
      '/test',
      null,
      privateKey,
      formattedPublicKey,
      1704067200
    );

    expect(headers['X-IDK-Signature']).toMatch(/^1704067200:.+$/);
  });

  it('uses current timestamp when not provided', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const before = Math.floor(Date.now() / 1000);
    const headers = await signRequest('GET', '/test', null, privateKey, formattedPublicKey);
    const after = Math.floor(Date.now() / 1000);
    const [timestampStr] = headers['X-IDK-Signature'].split(':');
    const timestamp = parseInt(timestampStr, 10);
    expect(timestamp).toBeGreaterThanOrEqual(before);
    expect(timestamp).toBeLessThanOrEqual(after);
  });
});
