import { test, expect } from 'vitest';
import { createServer as createHttpServer } from 'node:http';
import { detectPublicIp } from './public-ip.js';

function startFake(reply: string | ((req: { url?: string }) => string), statusCode = 200) {
  return new Promise<{ url: string; close: () => void; hits: number }>((resolve) => {
    let hits = 0;
    const server = createHttpServer((req, res) => {
      hits += 1;
      const body = typeof reply === 'string' ? reply : reply(req);
      res.writeHead(statusCode, { 'Content-Type': 'text/plain' });
      res.end(body);
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({
        url: `http://127.0.0.1:${port}/`,
        close: () => server.close(),
        get hits() {
          return hits;
        },
      } as { url: string; close: () => void; hits: number });
    });
  });
}

test('detectPublicIp returns confirmed=true when two providers agree', async () => {
  const a = await startFake('1.2.3.4\n');
  const b = await startFake('1.2.3.4');

  try {
    const result = await detectPublicIp({ providers: [a.url, b.url] });
    expect(result.ip).toBe('1.2.3.4');
    expect(result.confirmed).toBe(true);
  } finally {
    a.close();
    b.close();
  }
});

test('detectPublicIp returns confirmed=false when only one provider responds', async () => {
  const a = await startFake('5.6.7.8');
  const dead = await startFake('placeholder');
  dead.close();

  try {
    const result = await detectPublicIp({ providers: [a.url, dead.url] });
    expect(result.ip).toBe('5.6.7.8');
    expect(result.confirmed).toBe(false);
  } finally {
    a.close();
  }
});

test('detectPublicIp continues to the next provider on disagreement until one confirms', async () => {
  // a says 1.1.1.1, b says 2.2.2.2, c says 1.1.1.1 — c confirms a.
  const a = await startFake('1.1.1.1');
  const b = await startFake('2.2.2.2');
  const c = await startFake('1.1.1.1');

  try {
    const result = await detectPublicIp({ providers: [a.url, b.url, c.url] });
    expect(result.ip).toBe('1.1.1.1');
    expect(result.confirmed).toBe(true);
  } finally {
    a.close();
    b.close();
    c.close();
  }
});

test('detectPublicIp rejects bodies that are not a bare IPv4', async () => {
  const garbage = await startFake('<html>not an ip</html>');
  const good = await startFake('9.9.9.9');

  try {
    const result = await detectPublicIp({ providers: [garbage.url, good.url] });
    expect(result.ip).toBe('9.9.9.9');
    expect(result.confirmed).toBe(false);
  } finally {
    garbage.close();
    good.close();
  }
});

test('detectPublicIp skips a provider that returns a private/reserved IP', async () => {
  // A lying/compromised provider hands back loopback (or metadata/RFC1918); we must
  // not advertise it. Detection should fall through to the honest provider.
  const liar = await startFake('127.0.0.1');
  const good = await startFake('9.9.9.9');

  try {
    const result = await detectPublicIp({ providers: [liar.url, good.url] });
    expect(result.ip).toBe('9.9.9.9');
  } finally {
    liar.close();
    good.close();
  }
});

test('detectPublicIp throws when no provider returns a valid IP', async () => {
  const dead = await startFake('placeholder');
  dead.close();

  await expect(detectPublicIp({ providers: [dead.url] })).rejects.toThrow(/No public-IP provider/);
});
