import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import { signatureVerificationPlugin } from './fastify-plugin';
import { signRequest } from './signing';
import { generateKeyPair, formatPublicKey } from '@/identity/keys';

describe('signatureVerificationPlugin', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date('2024-01-01T12:00:00Z'));

    app = Fastify();
    await app.register(signatureVerificationPlugin);

    // Add a protected route
    app.post('/protected', async (request) => {
      return { peer: request.peer };
    });

    // Add an unprotected route
    app.get(
      '/public',
      {
        config: { skipSignatureVerification: true },
      },
      async () => {
        return { message: 'public' };
      }
    );

    await app.ready();
  });

  afterEach(async () => {
    vi.useRealTimers();
    await app.close();
  });

  it('allows valid signed requests', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const body = JSON.stringify({ message: 'Hello' });

    const headers = await signRequest('POST', '/protected', body, privateKey, formattedPublicKey);

    const response = await app.inject({
      method: 'POST',
      url: '/protected',
      headers: {
        'content-type': 'application/json',
        'x-idk-signature': headers['X-IDK-Signature'],
        'x-idk-publickey': headers['X-IDK-PublicKey'],
      },
      payload: body,
    });

    expect(response.statusCode).toBe(200);
    const data = response.json();
    expect(data.peer.publicKey).toBe(formattedPublicKey);
    expect(data.peer.timestamp).toBeTypeOf('number');
  });

  it('allows requests to unprotected routes without signature', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/public',
    });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ message: 'public' });
  });

  it('rejects requests without signature header', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/protected',
      headers: {
        'content-type': 'application/json',
        'x-idk-publickey': 'ed25519:abc123',
      },
      payload: JSON.stringify({ message: 'Hello' }),
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe('missing_signature');
  });

  it('rejects requests without public key header', async () => {
    const response = await app.inject({
      method: 'POST',
      url: '/protected',
      headers: {
        'content-type': 'application/json',
        'x-idk-signature': '1704067200:abc123',
      },
      payload: JSON.stringify({ message: 'Hello' }),
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe('missing_signature');
  });

  it('rejects requests with invalid signature', async () => {
    const { publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const timestamp = Math.floor(Date.now() / 1000);

    const response = await app.inject({
      method: 'POST',
      url: '/protected',
      headers: {
        'content-type': 'application/json',
        'x-idk-signature': `${timestamp}:invalidbase64signature`,
        'x-idk-publickey': formattedPublicKey,
      },
      payload: JSON.stringify({ message: 'Hello' }),
    });

    expect(response.statusCode).toBe(401);

    // Could be invalid_signature_format or signature_invalid depending on base64 validity
    expect(['invalid_signature_format', 'signature_invalid']).toContain(response.json().error);
  });

  it('rejects requests with expired signature', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const body = JSON.stringify({ message: 'Hello' });
    const sixMinutesAgo = Math.floor(Date.now() / 1000) - 360;

    const headers = await signRequest(
      'POST',
      '/protected',
      body,
      privateKey,
      formattedPublicKey,
      sixMinutesAgo
    );

    const response = await app.inject({
      method: 'POST',
      url: '/protected',
      headers: {
        'content-type': 'application/json',
        'x-idk-signature': headers['X-IDK-Signature'],
        'x-idk-publickey': headers['X-IDK-PublicKey'],
      },
      payload: body,
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe('signature_expired');
  });

  it('rejects requests with tampered body', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const originalBody = JSON.stringify({ message: 'Hello' });
    const tamperedBody = JSON.stringify({ message: 'Tampered!' });

    const headers = await signRequest(
      'POST',
      '/protected',
      originalBody,
      privateKey,
      formattedPublicKey
    );

    const response = await app.inject({
      method: 'POST',
      url: '/protected',
      headers: {
        'content-type': 'application/json',
        'x-idk-signature': headers['X-IDK-Signature'],
        'x-idk-publickey': headers['X-IDK-PublicKey'],
      },
      payload: tamperedBody,
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe('signature_invalid');
  });

  it('rejects requests signed for different path', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const body = JSON.stringify({ message: 'Hello' });

    // Sign for /other-path
    const headers = await signRequest('POST', '/other-path', body, privateKey, formattedPublicKey);

    // Send to /protected
    const response = await app.inject({
      method: 'POST',
      url: '/protected',
      headers: {
        'content-type': 'application/json',
        'x-idk-signature': headers['X-IDK-Signature'],
        'x-idk-publickey': headers['X-IDK-PublicKey'],
      },
      payload: body,
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe('signature_invalid');
  });

  it('respects custom time window', async () => {
    // Create new app with shorter time window
    const shortWindowApp = Fastify();

    await shortWindowApp.register(signatureVerificationPlugin, {
      timeWindowSeconds: 60,
    });

    shortWindowApp.post('/test', async (request) => ({ peer: request.peer }));
    await shortWindowApp.ready();
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);
    const body = JSON.stringify({ message: 'Hello' });
    const twoMinutesAgo = Math.floor(Date.now() / 1000) - 120;

    const headers = await signRequest(
      'POST',
      '/test',
      body,
      privateKey,
      formattedPublicKey,
      twoMinutesAgo
    );

    const response = await shortWindowApp.inject({
      method: 'POST',
      url: '/test',
      headers: {
        'content-type': 'application/json',
        'x-idk-signature': headers['X-IDK-Signature'],
        'x-idk-publickey': headers['X-IDK-PublicKey'],
      },
      payload: body,
    });

    expect(response.statusCode).toBe(401);
    expect(response.json().error).toBe('signature_expired');
    await shortWindowApp.close();
  });
});
