import { test, expect } from 'vitest';
import { createServer as createHttpServer } from 'node:http';
import { updateDuckdnsRecord } from './duckdns.js';

interface CapturedRequest {
  url: string;
  query: URLSearchParams;
}

/**
 * Spin up a stand-in for the Duck DNS update endpoint that captures the
 * incoming request and returns a configurable body. The function returns an
 * absolute baseUrl that tests pass into `updateDuckdnsRecord({ baseUrl })`.
 */
function withFakeDuckdns(
  responseBody: string,
  statusCode = 200,
): Promise<{ baseUrl: string; getCapture: () => CapturedRequest | null; close: () => void }> {
  return new Promise((resolve) => {
    let captured: CapturedRequest | null = null;
    const server = createHttpServer((req, res) => {
      const url = new URL(req.url ?? '/', 'http://placeholder');
      captured = { url: req.url ?? '/', query: url.searchParams };
      res.writeHead(statusCode, { 'Content-Type': 'text/plain' });
      res.end(responseBody);
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({
        baseUrl: `http://127.0.0.1:${port}/update`,
        getCapture: () => captured,
        close: () => server.close(),
      });
    });
  });
}

test('updateDuckdnsRecord sends hostname + token + verbose=true and parses OK', async () => {
  const fake = await withFakeDuckdns('OK\n1.2.3.4\n\nUPDATED');

  try {
    const result = await updateDuckdnsRecord({
      hostname: 'mynode',
      token: 'abc-123',
      baseUrl: fake.baseUrl,
    });

    expect(result.ok).toBe(true);
    expect(result.status).toBe('OK');
    expect(result.rawResponse).toBe('OK\n1.2.3.4\n\nUPDATED');

    const capture = fake.getCapture();
    expect(capture).not.toBeNull();
    expect(capture!.query.get('domains')).toBe('mynode');
    expect(capture!.query.get('token')).toBe('abc-123');
    expect(capture!.query.get('verbose')).toBe('true');
    // No IP unless the caller passed one.
    expect(capture!.query.get('ip')).toBeNull();
  } finally {
    fake.close();
  }
});

test('updateDuckdnsRecord passes ip param when provided', async () => {
  const fake = await withFakeDuckdns('OK\n5.6.7.8\n\nUPDATED');

  try {
    await updateDuckdnsRecord({
      hostname: 'mynode',
      token: 'abc-123',
      ip: '5.6.7.8',
      baseUrl: fake.baseUrl,
    });

    expect(fake.getCapture()!.query.get('ip')).toBe('5.6.7.8');
  } finally {
    fake.close();
  }
});

test('updateDuckdnsRecord returns ok=false when Duck DNS replies KO', async () => {
  const fake = await withFakeDuckdns('KO');

  try {
    const result = await updateDuckdnsRecord({
      hostname: 'bad',
      token: 'wrong',
      baseUrl: fake.baseUrl,
    });

    expect(result.ok).toBe(false);
    expect(result.status).toBe('KO');
  } finally {
    fake.close();
  }
});

test('updateDuckdnsRecord rejects on network error (server unreachable)', async () => {
  // Bind/close to claim+release a port — nothing will be listening when we hit it.
  const fake = await withFakeDuckdns('OK');
  fake.close();

  await expect(
    updateDuckdnsRecord({
      hostname: 'mynode',
      token: 'tok',
      baseUrl: fake.baseUrl,
    }),
  ).rejects.toThrow();
});

test('updateDuckdnsRecord URL-encodes characters in token/hostname', async () => {
  const fake = await withFakeDuckdns('OK');

  try {
    await updateDuckdnsRecord({
      hostname: 'my node',
      token: 'a&b=c',
      baseUrl: fake.baseUrl,
    });

    // URLSearchParams handled the encoding correctly; the server received the
    // original values after decoding.
    expect(fake.getCapture()!.query.get('domains')).toBe('my node');
    expect(fake.getCapture()!.query.get('token')).toBe('a&b=c');
  } finally {
    fake.close();
  }
});
