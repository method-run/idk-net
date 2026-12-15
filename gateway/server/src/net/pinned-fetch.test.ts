import { test, expect } from 'vitest';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { generateSelfSignedCert } from '../crypto/tls-cert.js';
import { pinnedRequest } from './pinned-fetch.js';
import { generateNodeCa, signNodeLeaf } from '../tls/node-ca.js';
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

// A door for a friend's node at 127.0.0.1, sending the given certificate. Returns what the
// call got (status or error message) and the name the call asked for.
async function callDoor(
  serverTls: { cert: string; key: string },
  options: { nodeCaPem?: string; hashDomain?: string; unverified?: boolean },
): Promise<{ result: number | string; name: string | undefined }> {
  let seen: string | false | null | undefined;
  const server = createHttpsServer({ ...DOOR_TLS_OPTIONS, ...serverTls }, (req, res) => {
    seen = (req.socket as import('node:tls').TLSSocket).servername;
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
      ...options,
    });
    return { result: response.status, name: seen || undefined };
  } catch (err) {
    return { result: (err as Error).message, name: seen || undefined };
  } finally {
    server.close();
  }
}

const node = generateNodeCa('node.abcd1234.idknet', 'friend');
const leaf = { cert: node.leaf.certPem, key: node.leaf.keyPem };

test("a call pinned to a friend's node CA asks for node.<hash>.idknet and accepts the node leaf", async () => {
  expect(await callDoor(leaf, { nodeCaPem: node.ca.certPem, hashDomain: 'abcd1234' })).toEqual({
    result: 200,
    name: 'node.abcd1234.idknet',
  });
});

test('a call pinned to a node CA refuses a leaf for the bare <hash>.idknet, the name kept for browsers', async () => {
  const bare = signNodeLeaf(node.ca, 'abcd1234.idknet');
  const { result } = await callDoor(
    { cert: bare.certPem, key: bare.keyPem },
    { nodeCaPem: node.ca.certPem, hashDomain: 'abcd1234' },
  );

  expect(result).not.toBe(200);
});

test('a call pinned to a node CA refuses a leaf from another node CA', async () => {
  const other = generateNodeCa('node.abcd1234.idknet', 'mallory');
  const { result } = await callDoor(
    { cert: other.leaf.certPem, key: other.leaf.keyPem },
    {
      nodeCaPem: node.ca.certPem,
      hashDomain: 'abcd1234',
    },
  );

  expect(result).not.toBe(200);
});

test('a call pinned to a node CA refuses a leaf for another .idknet name', async () => {
  const { result } = await callDoor(leaf, { nodeCaPem: node.ca.certPem, hashDomain: 'ffff0000' });

  expect(result).not.toBe(200);
});

test('a call pinned to a node CA refuses the personal-CA (P-384) certificate', async () => {
  const p384 = await generateSelfSignedCert({ commonName: 'abcd1234.idknet', validityDays: 1 });
  const { result } = await callDoor(
    { cert: p384.certPem, key: p384.keyPem },
    {
      nodeCaPem: node.ca.certPem,
      hashDomain: 'abcd1234',
    },
  );

  expect(result).not.toBe(200);
});

test('a pinned call needs the hash domain', async () => {
  await expect(
    pinnedRequest({ url: new URL('https://127.0.0.1:1/'), method: 'GET', headers: {}, nodeCaPem: node.ca.certPem }),
  ).rejects.toThrow('hash domain');
});

test('an unverified call (the card fetch) accepts any certificate and asks for no extra name', async () => {
  const self = await generateSelfSignedCert({ commonName: 'peer', validityDays: 1 });

  expect(await callDoor({ cert: self.certPem, key: self.keyPem }, { unverified: true })).toEqual({
    result: 200,
    name: undefined,
  });
});

test('a call with no pin checks the certificate against the system roots', async () => {
  const self = await generateSelfSignedCert({ commonName: 'peer', validityDays: 1 });
  const { result } = await callDoor({ cert: self.certPem, key: self.keyPem }, {});

  expect(result).not.toBe(200);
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
      unverified: true,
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
