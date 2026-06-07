import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createServer, type Server } from 'node:http';
import { setDuckdnsTxt, clearDuckdnsTxt } from './duckdns-txt.js';

/**
 * Spin up a tiny in-process HTTP server that records the URL the helper hit
 * and replies with whatever body the test set up. Avoids real Duck DNS calls
 * and is faster + more deterministic than mocking global fetch.
 */
function startStub(reply: { status?: number; body?: string } = {}) {
  const calls: { method: string; url: string }[] = [];
  const server = createServer((req, res) => {
    calls.push({ method: req.method ?? '', url: req.url ?? '' });
    res.statusCode = reply.status ?? 200;
    res.end(reply.body ?? 'OK\n');
  });

  return new Promise<{ server: Server; baseUrl: string; calls: typeof calls }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();

      if (!addr || typeof addr === 'string') throw new Error('bad listen');

      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/update`, calls });
    });
  });
}

describe('setDuckdnsTxt', () => {
  let stub: Awaited<ReturnType<typeof startStub>>;

  beforeEach(async () => {
    stub = await startStub({ body: 'OK\nset-txt\n' });
  });

  afterEach(() => {
    stub.server.close();
  });

  it('returns ok:true on Duck DNS OK reply', async () => {
    const result = await setDuckdnsTxt({
      hostname: 'mynode',
      token: 'abc-123',
      value: 'challenge-value',
      baseUrl: stub.baseUrl,
    });
    expect(result.ok).toBe(true);
    expect(result.status).toBe('OK');
  });

  it('passes hostname, token, txt, and verbose=true', async () => {
    await setDuckdnsTxt({
      hostname: 'mynode',
      token: 'abc-123',
      value: 'challenge-value',
      baseUrl: stub.baseUrl,
    });
    expect(stub.calls).toHaveLength(1);
    const url = new URL(`http://localhost${stub.calls[0].url}`);
    expect(url.searchParams.get('domains')).toBe('mynode');
    expect(url.searchParams.get('token')).toBe('abc-123');
    expect(url.searchParams.get('txt')).toBe('challenge-value');
    expect(url.searchParams.get('verbose')).toBe('true');
  });
});

describe('setDuckdnsTxt — error paths', () => {
  let stub: Awaited<ReturnType<typeof startStub>>;

  afterEach(() => {
    stub?.server.close();
  });

  it('returns ok:false on Duck DNS KO reply', async () => {
    stub = await startStub({ body: 'KO\n' });
    const result = await setDuckdnsTxt({
      hostname: 'mynode',
      token: 'bad-token',
      value: 'whatever',
      baseUrl: stub.baseUrl,
    });
    expect(result.ok).toBe(false);
    expect(result.status).toBe('KO');
  });
});

describe('clearDuckdnsTxt', () => {
  let stub: Awaited<ReturnType<typeof startStub>>;

  beforeEach(async () => {
    stub = await startStub({ body: 'OK\n' });
  });

  afterEach(() => {
    stub.server.close();
  });

  it('passes clear=true alongside an empty txt', async () => {
    await clearDuckdnsTxt({
      hostname: 'mynode',
      token: 'abc-123',
      baseUrl: stub.baseUrl,
    });
    const url = new URL(`http://localhost${stub.calls[0].url}`);
    expect(url.searchParams.get('clear')).toBe('true');
    expect(url.searchParams.get('txt')).toBe('');
  });
});
