import { test, expect } from 'vitest';
import { createServer as createTlsServer, connect as tlsConnect } from 'node:tls';
import type { Server as TlsServer } from 'node:tls';
import { generateSelfSignedCert, computeCertFingerprint, verifyPinnedFingerprint } from './tls-cert.js';

function startEchoTlsServer(certPem: string, keyPem: string): Promise<{ server: TlsServer; port: number }> {
  return new Promise((resolve) => {
    const server = createTlsServer({ cert: certPem, key: keyPem }, (socket) => {
      socket.end('ok');
    });
    server.listen(0, '127.0.0.1', () => {
      const port = (server.address() as { port: number }).port;
      resolve({ server, port });
    });
  });
}

test('generateSelfSignedCert produces a PEM cert and PEM private key', async () => {
  const result = await generateSelfSignedCert({ commonName: 'idk-node', validityDays: 365 });
  expect(result.certPem).toMatch(/^-----BEGIN CERTIFICATE-----/);
  expect(result.certPem).toMatch(/-----END CERTIFICATE-----\s*$/);
  expect(result.keyPem).toMatch(/^-----BEGIN PRIVATE KEY-----/);
  expect(result.keyPem).toMatch(/-----END PRIVATE KEY-----\s*$/);
});

test('computeCertFingerprint returns a stable lowercase hex SHA-256 digest', async () => {
  const { certPem } = await generateSelfSignedCert({ commonName: 'idk-node', validityDays: 365 });
  const fp1 = computeCertFingerprint(certPem);
  const fp2 = computeCertFingerprint(certPem);
  expect(fp1).toBe(fp2);
  expect(fp1).toMatch(/^[0-9a-f]{64}$/);
});

test('two generated certs have different fingerprints', async () => {
  const a = await generateSelfSignedCert({ commonName: 'idk-node', validityDays: 365 });
  const b = await generateSelfSignedCert({ commonName: 'idk-node', validityDays: 365 });
  expect(computeCertFingerprint(a.certPem)).not.toBe(computeCertFingerprint(b.certPem));
});

test('verifyPinnedFingerprint accepts a matching fingerprint', async () => {
  const { certPem, keyPem } = await generateSelfSignedCert({ commonName: 'pinning-test', validityDays: 30 });
  const expected = computeCertFingerprint(certPem);
  const { server, port } = await startEchoTlsServer(certPem, keyPem);

  await new Promise<void>((resolve, reject) => {
    const socket = tlsConnect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
      try {
        verifyPinnedFingerprint(socket, expected);
        socket.end();
        resolve();
      } catch (err) {
        reject(err);
      }
    });
    socket.on('error', reject);
  });

  server.close();
});

test('verifyPinnedFingerprint throws on fingerprint mismatch', async () => {
  const a = await generateSelfSignedCert({ commonName: 'cert-a', validityDays: 30 });
  const b = await generateSelfSignedCert({ commonName: 'cert-b', validityDays: 30 });
  const wrongExpected = computeCertFingerprint(b.certPem);
  const { server, port } = await startEchoTlsServer(a.certPem, a.keyPem);

  let thrown: Error | null = null;
  await new Promise<void>((resolve) => {
    const socket = tlsConnect({ host: '127.0.0.1', port, rejectUnauthorized: false }, () => {
      try {
        verifyPinnedFingerprint(socket, wrongExpected);
      } catch (err) {
        thrown = err as Error;
      }
      socket.end();
      resolve();
    });
    socket.on('error', () => resolve());
  });

  server.close();
  expect(thrown).toBeInstanceOf(Error);
  expect(thrown!.message).toMatch(/fingerprint mismatch/);
});
