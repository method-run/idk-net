import 'reflect-metadata'; // must load before @peculiar/x509 (tsyringe) — see custom-ca.ts
import { test, expect, vi, afterEach } from 'vitest';
import { createServer, type Server } from 'node:https';
import { connect } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { generateCa, signLeaf } from './custom-ca.js';
import { createDoorCertificates } from './door-certs.js';
import { DOOR_TLS_OPTIONS, PEER_CLIENT_TLS_OPTIONS } from './policy.js';

const DUCK_NAME = 'alice.duckdns.org';
const HASH_NAME = 'abcd1234.idknet';
const DAY_MS = 86_400_000;

let server: Server | null = null;

afterEach(async () => {
  await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
  server = null;
});

// The personal-CA leaf, and a stand-in for a Let's Encrypt certificate from another CA.
async function makeCerts() {
  const ca = await generateCa('alice personal CA');
  const caLeaf = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: HASH_NAME,
    sans: ['localhost', '127.0.0.1', DUCK_NAME, HASH_NAME],
  });
  const publicCa = await generateCa('public CA');
  const le = await signLeaf({
    caCertPem: publicCa.certPem,
    caKeyPem: publicCa.keyPem,
    commonName: DUCK_NAME,
    sans: [DUCK_NAME],
  });
  return { caLeaf: { cert: caLeaf.certPem, key: caLeaf.keyPem }, le: { cert: le.certPem, key: le.keyPem } };
}

async function listen(options: object): Promise<number> {
  server = createServer({ ...DOOR_TLS_OPTIONS, ...options }, (_req, res) => res.end('ok'));
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return (server!.address() as AddressInfo).port;
}

// The certificate a caller gets when it asks for this name. No name, as a browser does for an IP address.
function certFor(port: number, servername?: string, extra: object = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: '127.0.0.1', port, servername, rejectUnauthorized: false, ...extra }, () => {
      const pem = new X509Certificate(socket.getPeerX509Certificate()!.raw).toString();
      socket.end();
      resolve(pem);
    });
    socket.on('error', reject);
  });
}

function sameCert(a: string, b: string): boolean {
  return new X509Certificate(a).fingerprint256 === new X509Certificate(b).fingerprint256;
}

test("with no Let's Encrypt certificate, every name gets the personal-CA certificate", async () => {
  const { caLeaf } = await makeCerts();
  const port = await listen(createDoorCertificates(caLeaf).httpsOptions('public'));

  for (const name of [undefined, DUCK_NAME, HASH_NAME]) {
    expect(sameCert(await certFor(port, name), caLeaf.cert)).toBe(true);
  }
});

test("a caller that asks for the Duck DNS name gets Let's Encrypt; no name and the .idknet name get the personal CA", async () => {
  const { caLeaf, le } = await makeCerts();
  const doors = createDoorCertificates(caLeaf);
  doors.setLetsEncrypt({ ...le, notAfter: new Date(Date.now() + 60 * DAY_MS) });
  const port = await listen(doors.httpsOptions('public'));

  expect(sameCert(await certFor(port, DUCK_NAME), le.cert)).toBe(true);
  expect(sameCert(await certFor(port, DUCK_NAME.toUpperCase()), le.cert)).toBe(true);
  expect(sameCert(await certFor(port), caLeaf.cert)).toBe(true);
  expect(sameCert(await certFor(port, HASH_NAME), caLeaf.cert)).toBe(true);
  expect(sameCert(await certFor(port, 'other.duckdns.org'), caLeaf.cert)).toBe(true);
});

test("an expired Let's Encrypt certificate is never sent", async () => {
  const { caLeaf, le } = await makeCerts();
  const doors = createDoorCertificates(caLeaf);
  doors.setLetsEncrypt({ ...le, notAfter: new Date(Date.now() - DAY_MS) });
  const port = await listen(doors.httpsOptions('public'));

  expect(sameCert(await certFor(port, DUCK_NAME), caLeaf.cert)).toBe(true);
});

test("a renewed Let's Encrypt certificate reaches a running door, and the default stays the same", async () => {
  const { caLeaf, le } = await makeCerts();
  const doors = createDoorCertificates(caLeaf);
  const port = await listen(doors.httpsOptions('public'));
  expect(sameCert(await certFor(port, DUCK_NAME), caLeaf.cert)).toBe(true);

  doors.setLetsEncrypt({ ...le, notAfter: new Date(Date.now() + 60 * DAY_MS) });

  expect(sameCert(await certFor(port, DUCK_NAME), le.cert)).toBe(true);
  expect(sameCert(await certFor(port), caLeaf.cert)).toBe(true);
});

test("the door rules still hold when the door sends Let's Encrypt: a friend's hybrid-only call connects, TLS 1.2 fails", async () => {
  const { caLeaf, le } = await makeCerts();
  const doors = createDoorCertificates(caLeaf);
  doors.setLetsEncrypt({ ...le, notAfter: new Date(Date.now() + 60 * DAY_MS) });
  const port = await listen(doors.httpsOptions('public'));

  expect(sameCert(await certFor(port, DUCK_NAME, PEER_CLIENT_TLS_OPTIONS), le.cert)).toBe(true);
  await expect(certFor(port, DUCK_NAME, { maxVersion: 'TLSv1.2' })).rejects.toThrow();
});

test('a re-signed personal-CA certificate reaches a running door at once; the name check and the door rules stay', async () => {
  const { caLeaf, le } = await makeCerts();
  const { caLeaf: newLeaf } = await makeCerts();
  const doors = createDoorCertificates(caLeaf);
  doors.setLetsEncrypt({ ...le, notAfter: new Date(Date.now() + 60 * DAY_MS) });
  const port = await listen(doors.httpsOptions('public'));
  doors.attach(server!, 'public');

  doors.setDefault(newLeaf);

  expect(sameCert(await certFor(port), newLeaf.cert)).toBe(true);
  expect(sameCert(await certFor(port, HASH_NAME, PEER_CLIENT_TLS_OPTIONS), newLeaf.cert)).toBe(true);
  expect(sameCert(await certFor(port, DUCK_NAME), le.cert)).toBe(true);
  await expect(certFor(port, undefined, { maxVersion: 'TLSv1.2' })).rejects.toThrow();
  // A door built after the swap starts with the new certificate.
  expect(sameCert(doors.httpsOptions('public').cert, newLeaf.cert)).toBe(true);
});

test('a swap closes the idle connections of each door, so no browser keeps the old certificate', async () => {
  const { caLeaf } = await makeCerts();
  const { caLeaf: newLeaf } = await makeCerts();
  const doors = createDoorCertificates(caLeaf);
  const door = { setSecureContext: vi.fn(), closeIdleConnections: vi.fn() };
  doors.attach(door, 'public');

  doors.setDefault(newLeaf);

  expect(door.setSecureContext).toHaveBeenCalledTimes(1);
  expect(door.closeIdleConnections).toHaveBeenCalledTimes(1);
});
