import 'reflect-metadata'; // must load before @peculiar/x509 (tsyringe) — see custom-ca.ts
import { test, expect, afterEach } from 'vitest';
import { createServer, type Server } from 'node:https';
import { connect } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { crossSignCa, generateCa, signLeaf } from './custom-ca.js';
import { createDoorCertificates, type DoorCertificates, type DoorKind } from './door-certs.js';
import { DOOR_TLS_OPTIONS, PEER_CLIENT_TLS_OPTIONS } from './policy.js';

// Replacing the CA, over real TLS: during the overlap a caller that trusts the old CA, the
// new CA, or both connects to the public door. The admin door accepts only the new CA. After
// the end, only the new CA works. The checks look only at whether the call connects, because
// the client does not report the path it checked.

const HASH_NAME = 'abcd1234.idknet';
const DAY_MS = 86_400_000;
const servers: Server[] = [];

afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
});

async function listen(doors: DoorCertificates, kind: DoorKind): Promise<number> {
  const server = createServer({ ...DOOR_TLS_OPTIONS, ...doors.httpsOptions(kind) }, (_req, res) => res.end('ok'));
  servers.push(server);
  doors.attach(server, kind);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return (server.address() as AddressInfo).port;
}

// Whether a caller that trusts only these CAs connects, as a friend's node does: it pins
// the CA and asks for the node's .idknet name, with no host name check.
function connects(port: number, ca: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = connect(
      {
        ...PEER_CLIENT_TLS_OPTIONS,
        host: '127.0.0.1',
        port,
        servername: HASH_NAME,
        ca,
        checkServerIdentity: () => undefined,
      },
      () => {
        socket.end();
        resolve(true);
      },
    );
    socket.on('error', () => resolve(false));
  });
}

// An older P-256 CA, as on a node made before P-384, and its P-384 replacement. The leaf is
// signed by the new CA, as after the switch.
async function switched() {
  const oldCa = await generateCa('alice personal CA', 'P-256');
  const newCa = await generateCa('alice personal CA');
  const leaf = await signLeaf({
    caCertPem: newCa.certPem,
    caKeyPem: newCa.keyPem,
    commonName: HASH_NAME,
    sans: ['127.0.0.1', HASH_NAME],
  });
  const crossSigned = await crossSignCa({
    newCaCertPem: newCa.certPem,
    oldCaCertPem: oldCa.certPem,
    oldCaKeyPem: oldCa.keyPem,
    notAfter: new Date(Date.now() + 30 * DAY_MS),
  });
  const doors = createDoorCertificates({ cert: leaf.certPem, key: leaf.keyPem });
  return { oldCa: oldCa.certPem, newCa: newCa.certPem, crossSigned, doors };
}

test('during the overlap, the public door accepts a caller with the old CA, the new CA, or both', async () => {
  const { oldCa, newCa, crossSigned, doors } = await switched();
  doors.setOverlapChain(crossSigned);
  const port = await listen(doors, 'public');

  expect(await connects(port, [oldCa])).toBe(true);
  expect(await connects(port, [newCa])).toBe(true);
  expect(await connects(port, [oldCa, newCa])).toBe(true);
});

test('the admin door accepts only the new CA, during the overlap too', async () => {
  const { oldCa, newCa, crossSigned, doors } = await switched();
  doors.setOverlapChain(crossSigned);
  const port = await listen(doors, 'admin');

  expect(await connects(port, [oldCa])).toBe(false);
  expect(await connects(port, [newCa])).toBe(true);
});

test('after the end, the running public door accepts only the new CA', async () => {
  const { oldCa, newCa, crossSigned, doors } = await switched();
  doors.setOverlapChain(crossSigned);
  const port = await listen(doors, 'public');
  expect(await connects(port, [oldCa])).toBe(true);

  doors.setOverlapChain(null);

  expect(await connects(port, [oldCa])).toBe(false);
  expect(await connects(port, [newCa])).toBe(true);
});

test('only a copy signed by the old CA lets the old CA in', async () => {
  const { oldCa, newCa, doors } = await switched();
  const otherCa = await generateCa('alice personal CA', 'P-256');
  const wrong = await crossSignCa({
    newCaCertPem: newCa,
    oldCaCertPem: otherCa.certPem,
    oldCaKeyPem: otherCa.keyPem,
    notAfter: new Date(Date.now() + DAY_MS),
  });
  doors.setOverlapChain(wrong);
  const port = await listen(doors, 'public');

  expect(await connects(port, [oldCa])).toBe(false);
  expect(await connects(port, [newCa])).toBe(true);
});

test('the copy never ends after the old CA', async () => {
  const oldCa = await generateCa('alice personal CA', 'P-256');
  const newCa = await generateCa('alice personal CA');
  const copy = await crossSignCa({
    newCaCertPem: newCa.certPem,
    oldCaCertPem: oldCa.certPem,
    oldCaKeyPem: oldCa.keyPem,
    notAfter: new Date(Date.now() + 20 * 365 * DAY_MS),
  });

  expect(Date.parse(new X509Certificate(copy).validTo)).toBeLessThanOrEqual(
    Date.parse(new X509Certificate(oldCa.certPem).validTo),
  );
});
