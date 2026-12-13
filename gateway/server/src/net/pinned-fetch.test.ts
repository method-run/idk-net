import { test, expect } from 'vitest';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { generateSelfSignedCert, computeCertFingerprint } from '../crypto/tls-cert.js';
import { pinnedRequest } from './pinned-fetch.js';
import { generateCa, signLeaf } from '../tls/custom-ca.js';
import { DOOR_TLS_OPTIONS } from '../tls/policy.js';

test('pinnedRequest sends body and returns response over HTTP', async () => {
  let captured = '';
  const server = createHttpServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      captured = Buffer.concat(chunks).toString('utf-8');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('{"ok":true}');
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    const response = await pinnedRequest({
      url: new URL(`http://127.0.0.1:${port}/test`),
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{"hello":"world"}',
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe('{"ok":true}');
    expect(captured).toBe('{"hello":"world"}');
  } finally {
    server.close();
  }
});

test('pinnedRequest succeeds against HTTPS server when fingerprint matches', async () => {
  const { certPem, keyPem } = await generateSelfSignedCert({ commonName: 'pin-test', validityDays: 30 });
  const expected = computeCertFingerprint(certPem);

  const server = createHttpsServer({ ...DOOR_TLS_OPTIONS, cert: certPem, key: keyPem }, (req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    const response = await pinnedRequest({
      url: new URL(`https://127.0.0.1:${port}/`),
      method: 'GET',
      headers: {},
      tlsFingerprint: expected,
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe('ok');
  } finally {
    server.close();
  }
});

test('pinnedRequest rejects when response body exceeds the cap', async () => {
  // Server sends 80KB — above the 64KB cap.
  const server = createHttpServer((_req, res) => {
    res.writeHead(200);
    res.end(Buffer.alloc(80 * 1024, 'x'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    await expect(
      pinnedRequest({
        url: new URL(`http://127.0.0.1:${port}/`),
        method: 'GET',
        headers: {},
      }),
    ).rejects.toThrow(/exceeded/);
  } finally {
    server.close();
  }
});

test('pinnedRequest rejects with a timeout error when peer never responds', async () => {
  // Server accepts the connection but never writes a response — simulates a hung peer.
  const server = createHttpServer((_req, _res) => {
    // intentionally do nothing
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    await expect(
      pinnedRequest({
        url: new URL(`http://127.0.0.1:${port}/`),
        method: 'GET',
        headers: {},
        timeoutMs: 100,
      }),
    ).rejects.toThrow(/timeout/);
  } finally {
    server.closeAllConnections?.();
    server.close();
  }
});

test('pinnedRequest rejects when peer is unreachable', async () => {
  // Bind to a port, get the number, close — we now have a port nothing listens on.
  const server = createHttpServer(() => {});
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  await new Promise<void>((resolve) => server.close(() => resolve()));

  await expect(
    pinnedRequest({
      url: new URL(`http://127.0.0.1:${port}/`),
      method: 'GET',
      headers: {},
      timeoutMs: 2000,
    }),
  ).rejects.toThrow();
});

test('pinnedRequest returns non-2xx status without throwing', async () => {
  const server = createHttpServer((_req, res) => {
    res.writeHead(500, { 'Content-Type': 'application/json' });
    res.end('{"error":"internal"}');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    const response = await pinnedRequest({
      url: new URL(`http://127.0.0.1:${port}/`),
      method: 'GET',
      headers: {},
    });
    expect(response.status).toBe(500);
    expect(response.body).toBe('{"error":"internal"}');
  } finally {
    server.close();
  }
});

test('pinnedRequest ignores tlsFingerprint on http:// URLs (no pinning attempted)', async () => {
  // If pinning were attempted on HTTP, the secureConnect handler would never fire
  // and verifyPinnedFingerprint would never run — but rejectUnauthorized/checkServerIdentity
  // would also be set on a plain HTTP request, which is meaningless. The right behavior
  // is to silently skip pinning when the URL isn't HTTPS.
  const server = createHttpServer((_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    const response = await pinnedRequest({
      url: new URL(`http://127.0.0.1:${port}/`),
      method: 'GET',
      headers: {},
      // Garbage fingerprint — would mismatch if pinning ran; should be ignored.
      tlsFingerprint: 'deadbeef'.repeat(8),
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe('ok');
  } finally {
    server.close();
  }
});

test('pinnedRequest rejects HTTPS server when fingerprint does not match', async () => {
  const a = await generateSelfSignedCert({ commonName: 'cert-a', validityDays: 30 });
  const b = await generateSelfSignedCert({ commonName: 'cert-b', validityDays: 30 });
  const wrongFingerprint = computeCertFingerprint(b.certPem);

  const server = createHttpsServer({ ...DOOR_TLS_OPTIONS, cert: a.certPem, key: a.keyPem }, (_req, res) => {
    res.writeHead(200);
    res.end('should-not-receive');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    await expect(
      pinnedRequest({
        url: new URL(`https://127.0.0.1:${port}/`),
        method: 'GET',
        headers: {},
        tlsFingerprint: wrongFingerprint,
      }),
    ).rejects.toThrow(/fingerprint mismatch/);
  } finally {
    server.close();
  }
});

test('pinnedRequest (CA-pin) accepts a leaf that chains to the pinned CA', async () => {
  const ca = await generateCa('peer CA');
  const leaf = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: 'peer-node',
    sans: ['localhost', '127.0.0.1'],
  });

  const server = createHttpsServer({ ...DOOR_TLS_OPTIONS, cert: leaf.certPem, key: leaf.keyPem }, (_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    const response = await pinnedRequest({
      url: new URL(`https://127.0.0.1:${port}/`),
      method: 'GET',
      headers: {},
      caCertPem: ca.certPem,
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe('ok');
  } finally {
    server.close();
  }
});

test('pinnedRequest (CA-pin) rejects a leaf that does NOT chain to the pinned CA (MITM blocked)', async () => {
  const realCa = await generateCa('peer CA');
  const leaf = await signLeaf({
    caCertPem: realCa.certPem,
    caKeyPem: realCa.keyPem,
    commonName: 'peer-node',
    sans: ['localhost', '127.0.0.1'],
  });
  const attackerCa = await generateCa('attacker CA');

  const server = createHttpsServer({ ...DOOR_TLS_OPTIONS, cert: leaf.certPem, key: leaf.keyPem }, (_req, res) => {
    res.writeHead(200);
    res.end('should-not-receive');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    await expect(
      pinnedRequest({
        url: new URL(`https://127.0.0.1:${port}/`),
        method: 'GET',
        headers: {},
        caCertPem: attackerCa.certPem, // pin the WRONG CA — the served leaf can't chain to it
      }),
    ).rejects.toThrow();
  } finally {
    server.close();
  }
});

test('pinnedRequest (CA-pin) survives leaf rotation — a stale leaf fingerprint is ignored when a CA is pinned', async () => {
  const ca = await generateCa('peer CA');
  const leaf = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: 'peer-node',
    sans: ['localhost', '127.0.0.1'],
  });

  const server = createHttpsServer({ ...DOOR_TLS_OPTIONS, cert: leaf.certPem, key: leaf.keyPem }, (_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    const response = await pinnedRequest({
      url: new URL(`https://127.0.0.1:${port}/`),
      method: 'GET',
      headers: {},
      caCertPem: ca.certPem,
      tlsFingerprint: 'deadbeef'.repeat(8), // stale/wrong leaf fp — CA-pin must win and ignore it
    });
    expect(response.status).toBe(200);
    expect(response.body).toBe('ok');
  } finally {
    server.close();
  }
});

/**
 * Start an HTTPS peer with the given TLS options, call it with pinnedRequest, and close it.
 * Resolves to the status, or to the error message when the handshake fails.
 *
 * @complexity O(1) plus one handshake
 */
async function callPeerWithTls(tlsOptions: Record<string, string>): Promise<number | string> {
  const { certPem, keyPem } = await generateSelfSignedCert({ commonName: 'pq-test', validityDays: 30 });
  const server = createHttpsServer({ cert: certPem, key: keyPem, ...tlsOptions }, (_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    const response = await pinnedRequest({
      url: new URL(`https://127.0.0.1:${port}/`),
      method: 'GET',
      headers: {},
      tlsFingerprint: computeCertFingerprint(certPem),
    });
    return response.status;
  } catch (err) {
    return (err as Error).message;
  } finally {
    server.close();
  }
}

test('pinnedRequest offers the ML-KEM-1024 hybrid to a peer', async () => {
  expect(await callPeerWithTls({ ecdhCurve: 'SecP384r1MLKEM1024' })).toBe(200);
});

test('pinnedRequest refuses a peer that has only the ML-KEM-768 hybrid', async () => {
  expect(await callPeerWithTls({ ecdhCurve: 'X25519MLKEM768' })).not.toBe(200);
});

test('pinnedRequest refuses a peer that has only classical key exchange', async () => {
  expect(await callPeerWithTls({ ecdhCurve: 'X25519:P-256' })).not.toBe(200);
});

test('pinnedRequest refuses a peer that has only TLS 1.2', async () => {
  expect(await callPeerWithTls({ maxVersion: 'TLSv1.2' })).not.toBe(200);
});

// The name a call asks for (TLS SNI), as the door sees it. undefined when the call sends none.
async function nameAskedFor(
  host: string,
  options: { caCertPem?: string; tlsFingerprint?: string; hashDomain?: string },
  serverTls: { cert: string; key: string },
): Promise<string | undefined> {
  let seen: string | false | null | undefined;
  const server = createHttpsServer({ ...DOOR_TLS_OPTIONS, ...serverTls }, (req, res) => {
    seen = (req.socket as import('node:tls').TLSSocket).servername;
    res.writeHead(200);
    res.end('ok');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;

  try {
    await pinnedRequest({ url: new URL(`https://${host}:${port}/`), method: 'GET', headers: {}, ...options });
    return seen || undefined;
  } finally {
    server.close();
  }
}

test("a call to a friend's node asks for <hash>.idknet by name, at an IP address", async () => {
  const ca = await generateCa('peer CA');
  const leaf = await signLeaf({ caCertPem: ca.certPem, caKeyPem: ca.keyPem, commonName: 'peer', sans: ['127.0.0.1'] });

  const name = await nameAskedFor(
    '127.0.0.1',
    { caCertPem: ca.certPem, hashDomain: 'abcd1234' },
    { cert: leaf.certPem, key: leaf.keyPem },
  );

  expect(name).toBe('abcd1234.idknet');
});

test("a call to a friend's node asks for <hash>.idknet by name, at a host name", async () => {
  const ca = await generateCa('peer CA');
  const leaf = await signLeaf({ caCertPem: ca.certPem, caKeyPem: ca.keyPem, commonName: 'peer', sans: ['localhost'] });

  const name = await nameAskedFor(
    'localhost',
    { caCertPem: ca.certPem, hashDomain: 'abcd1234' },
    { cert: leaf.certPem, key: leaf.keyPem },
  );

  expect(name).toBe('abcd1234.idknet');
});

test('a friend with only a leaf fingerprint also gets asked for <hash>.idknet', async () => {
  const self = await generateSelfSignedCert({ commonName: 'peer', validityDays: 1 });
  const fingerprint = computeCertFingerprint(self.certPem);

  const name = await nameAskedFor(
    '127.0.0.1',
    { tlsFingerprint: fingerprint, hashDomain: 'abcd1234' },
    { cert: self.certPem, key: self.keyPem },
  );

  expect(name).toBe('abcd1234.idknet');
});

test('without a hash, a pinned call asks for no extra name', async () => {
  const ca = await generateCa('peer CA');
  const leaf = await signLeaf({ caCertPem: ca.certPem, caKeyPem: ca.keyPem, commonName: 'peer', sans: ['127.0.0.1'] });

  const name = await nameAskedFor('127.0.0.1', { caCertPem: ca.certPem }, { cert: leaf.certPem, key: leaf.keyPem });

  expect(name).toBeUndefined();
});
