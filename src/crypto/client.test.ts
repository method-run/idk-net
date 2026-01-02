import { describe, it, expect, afterAll, beforeAll } from 'vitest';
import Fastify, { FastifyInstance } from 'fastify';
import { createSignedClient } from './client';
import { signatureVerificationPlugin } from './fastify-plugin';
import { generateKeyPair, formatPublicKey } from '@/identity/keys';

describe('createSignedClient', () => {
  let server: FastifyInstance;
  let serverUrl: string;

  beforeAll(async () => {
    server = Fastify();
    await server.register(signatureVerificationPlugin);

    // Echo route that returns peer info and body
    server.post('/echo', async (request) => {
      return {
        peer: request.peer,
        body: request.body,
        method: request.method,
        url: request.url,
      };
    });

    server.get('/info', async (request) => {
      return {
        peer: request.peer,
        method: request.method,
        url: request.url,
      };
    });

    server.put('/update', async (request) => {
      return {
        peer: request.peer,
        body: request.body,
      };
    });

    server.delete('/remove', async (request) => {
      return {
        peer: request.peer,
        deleted: true,
      };
    });

    // Public route
    server.get(
      '/public',
      {
        config: { skipSignatureVerification: true },
      },
      async () => {
        return { message: 'public' };
      }
    );

    await server.listen({ port: 0, host: '127.0.0.1' });
    const address = server.server.address();

    if (typeof address === 'object' && address) {
      serverUrl = `http://127.0.0.1:${address.port}`;
    }
  });

  afterAll(async () => {
    await server.close();
  });

  it('makes signed GET requests', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const client = createSignedClient({
      privateKey,
      publicKey: formattedPublicKey,
      baseUrl: serverUrl,
    });

    const response = await client.get<{ peer: { publicKey: string } }>('/info');
    expect(response.ok).toBe(true);
    expect(response.status).toBe(200);
    expect(response.data.peer.publicKey).toBe(formattedPublicKey);
  });

  it('makes signed POST requests with body', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const client = createSignedClient({
      privateKey,
      publicKey: formattedPublicKey,
      baseUrl: serverUrl,
    });

    const response = await client.post<{ body: { message: string } }>('/echo', {
      message: 'Hello',
    });

    expect(response.ok).toBe(true);
    expect(response.data.body).toEqual({ message: 'Hello' });
  });

  it('makes signed PUT requests', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const client = createSignedClient({
      privateKey,
      publicKey: formattedPublicKey,
      baseUrl: serverUrl,
    });

    const response = await client.put<{ body: { data: number } }>('/update', {
      data: 42,
    });

    expect(response.ok).toBe(true);
    expect(response.data.body).toEqual({ data: 42 });
  });

  it('makes signed DELETE requests', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const client = createSignedClient({
      privateKey,
      publicKey: formattedPublicKey,
      baseUrl: serverUrl,
    });

    const response = await client.delete<{ deleted: boolean }>('/remove');

    expect(response.ok).toBe(true);
    expect(response.data.deleted).toBe(true);
  });

  it('works with full URLs (no baseUrl)', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const client = createSignedClient({
      privateKey,
      publicKey: formattedPublicKey,
    });

    const response = await client.get<{ peer: { publicKey: string } }>(`${serverUrl}/info`);
    expect(response.ok).toBe(true);
    expect(response.data.peer.publicKey).toBe(formattedPublicKey);
  });

  it('serializes body with canonical JSON (sorted keys)', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const client = createSignedClient({
      privateKey,
      publicKey: formattedPublicKey,
      baseUrl: serverUrl,
    });

    // Object with keys in non-alphabetical order
    const response = await client.post<{ body: Record<string, number> }>('/echo', {
      z: 1,
      a: 2,
      m: 3,
    });

    expect(response.ok).toBe(true);

    // Keys should be in original order in the response (server echoes parsed JSON)
    expect(response.data.body).toEqual({ z: 1, a: 2, m: 3 });
  });

  it('handles query parameters in path', async () => {
    const { privateKey, publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    const client = createSignedClient({
      privateKey,
      publicKey: formattedPublicKey,
      baseUrl: serverUrl,
    });

    const response = await client.get<{ url: string }>('/info?foo=bar&baz=qux');
    expect(response.ok).toBe(true);
    expect(response.data.url).toBe('/info?foo=bar&baz=qux');
  });

  it('returns 401 when server rejects signature', async () => {
    const { publicKey } = await generateKeyPair();
    const formattedPublicKey = formatPublicKey(publicKey);

    // Create client with wrong private key (different identity)
    const { privateKey: wrongPrivateKey } = await generateKeyPair();

    const client = createSignedClient({
      privateKey: wrongPrivateKey, // Wrong private key
      publicKey: formattedPublicKey, // But claiming this public key
      baseUrl: serverUrl,
    });

    const response = await client.get('/info');
    expect(response.ok).toBe(false);
    expect(response.status).toBe(401);
  });
});
