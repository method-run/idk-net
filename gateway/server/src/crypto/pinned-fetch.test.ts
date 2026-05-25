import { test, expect } from 'vitest';
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { generateSelfSignedCert, computeCertFingerprint } from './tls-cert.js';
import { pinnedRequest } from './pinned-fetch.js';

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

  const server = createHttpsServer({ cert: certPem, key: keyPem }, (req, res) => {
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

test('pinnedRequest rejects HTTPS server when fingerprint does not match', async () => {
  const a = await generateSelfSignedCert({ commonName: 'cert-a', validityDays: 30 });
  const b = await generateSelfSignedCert({ commonName: 'cert-b', validityDays: 30 });
  const wrongFingerprint = computeCertFingerprint(b.certPem);

  const server = createHttpsServer({ cert: a.certPem, key: a.keyPem }, (_req, res) => {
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
      })
    ).rejects.toThrow(/fingerprint mismatch/);
  } finally {
    server.close();
  }
});
