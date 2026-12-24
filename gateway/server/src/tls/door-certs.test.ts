import 'reflect-metadata'; // must load before @peculiar/x509 (tsyringe) — see custom-ca.ts
import { describe, test, expect, vi, afterEach } from 'vitest';
import { createServer, type Server } from 'node:https';
import { connect } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { crossSignCa, generateCa, signLeaf } from './custom-ca.js';
import { createDoorCertificates, type DoorKind } from './door-certs.js';
import { generateNodeCa } from './node-ca.js';
import { DOOR_TLS_OPTIONS, PEER_CLIENT_TLS_OPTIONS } from './policy.js';

const DUCK_NAME = 'alice.duckdns.org';
const HASH_NAME = 'abcd1234.idknet';
const NODE_NAME = 'node.abcd1234.idknet';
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

test("a friend's node that asks for node.<hash>.idknet gets the node leaf, which chains to the node CA it pins", async () => {
  const { caLeaf, le } = await makeCerts();
  const node = generateNodeCa(NODE_NAME, 'alice');
  const doors = createDoorCertificates(caLeaf);
  doors.setLetsEncrypt({ ...le, notAfter: new Date(Date.now() + 60 * DAY_MS) });
  doors.setNodeLeaf({ servername: NODE_NAME, cert: node.leaf.certPem, key: node.leaf.keyPem });
  const port = await listen(doors.httpsOptions('public'));

  expect(sameCert(await certFor(port, NODE_NAME), node.leaf.certPem)).toBe(true);
  // A browser that asks for the bare name gets the personal-CA chain, which it can check.
  expect(sameCert(await certFor(port, HASH_NAME), caLeaf.cert)).toBe(true);
  expect(sameCert(await certFor(port, DUCK_NAME), le.cert)).toBe(true);
  expect(sameCert(await certFor(port), caLeaf.cert)).toBe(true);

  // The way a friend's node calls: only the node CA is trusted, and the name is checked.
  const pinned = await certFor(port, NODE_NAME, {
    ...PEER_CLIENT_TLS_OPTIONS,
    rejectUnauthorized: true,
    ca: node.ca.certPem,
  });

  expect(new X509Certificate(pinned).publicKey.asymmetricKeyType).toBe('ml-dsa-87');
});

test("an app's public name gets the wildcard; the Duck DNS name, deeper names, and other names do not", async () => {
  const { caLeaf, le } = await makeCerts();
  const publicCa = await generateCa('public CA');
  const wildcard = await signLeaf({
    caCertPem: publicCa.certPem,
    caKeyPem: publicCa.keyPem,
    commonName: `*.${DUCK_NAME}`,
    sans: [`*.${DUCK_NAME}`],
  });
  const doors = createDoorCertificates(caLeaf);
  doors.setLetsEncrypt({ ...le, notAfter: new Date(Date.now() + 60 * DAY_MS) });
  doors.setLetsEncryptWildcard({
    cert: wildcard.certPem,
    key: wildcard.keyPem,
    notAfter: new Date(Date.now() + 60 * DAY_MS),
  });
  const port = await listen(doors.httpsOptions('admin'));

  expect(sameCert(await certFor(port, `guestbook.${DUCK_NAME}`), wildcard.certPem)).toBe(true);
  expect(sameCert(await certFor(port, `SOCIAL.${DUCK_NAME.toUpperCase()}`), wildcard.certPem)).toBe(true);
  // The Duck DNS name itself keeps the certificate it had.
  expect(sameCert(await certFor(port, DUCK_NAME), le.cert)).toBe(true);
  // One label only.
  expect(sameCert(await certFor(port, `a.b.${DUCK_NAME}`), caLeaf.cert)).toBe(true);
  expect(sameCert(await certFor(port, 'guestbook.bob.duckdns.org'), caLeaf.cert)).toBe(true);
  expect(sameCert(await certFor(port, `guestbook.${HASH_NAME}`), caLeaf.cert)).toBe(true);
  expect(sameCert(await certFor(port), caLeaf.cert)).toBe(true);

  // Leaving the easy mode stops it; so does an end date in the past.
  doors.setLetsEncryptWildcard(null);
  expect(sameCert(await certFor(port, `guestbook.${DUCK_NAME}`), caLeaf.cert)).toBe(true);
  doors.setLetsEncryptWildcard({
    cert: wildcard.certPem,
    key: wildcard.keyPem,
    notAfter: new Date(Date.now() - DAY_MS),
  });
  expect(sameCert(await certFor(port, `guestbook.${DUCK_NAME}`), caLeaf.cert)).toBe(true);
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

// Each door, in each mode, for each name a caller can ask for. One Let's Encrypt
// certificate covers both Duck DNS names, as in the easy mode with an admin name.
describe('which certificate each door sends', () => {
  const ADMIN_DUCK_NAME = 'alice-admin.duckdns.org';
  const NAMES = [
    { label: 'no name (an IP address)', servername: undefined, duck: false },
    { label: 'the public Duck DNS name', servername: DUCK_NAME, duck: true },
    { label: 'the admin Duck DNS name', servername: ADMIN_DUCK_NAME, duck: true },
    { label: '<hash>.idknet', servername: HASH_NAME, duck: false },
  ];
  const doorServers: Server[] = [];

  afterEach(async () => {
    await Promise.all(doorServers.splice(0).map((s) => new Promise((resolve) => s.close(resolve))));
  });

  async function startDoors(mode: 'easy' | 'private' | 'easy, during a CA overlap') {
    const ca = await generateCa('alice personal CA');
    const caLeaf = await signLeaf({
      caCertPem: ca.certPem,
      caKeyPem: ca.keyPem,
      commonName: HASH_NAME,
      sans: ['127.0.0.1', DUCK_NAME, ADMIN_DUCK_NAME, HASH_NAME],
    });
    const publicCa = await generateCa('public CA');
    const le = await signLeaf({
      caCertPem: publicCa.certPem,
      caKeyPem: publicCa.keyPem,
      commonName: DUCK_NAME,
      sans: [DUCK_NAME, ADMIN_DUCK_NAME],
    });
    // The old CA's signed copy of the new CA, which the public door sends during the overlap.
    const oldCa = await generateCa('alice old personal CA');
    const overlapCopy = await crossSignCa({
      newCaCertPem: ca.certPem,
      oldCaCertPem: oldCa.certPem,
      oldCaKeyPem: oldCa.keyPem,
      notAfter: new Date(Date.now() + 60 * DAY_MS),
    });
    const doors = createDoorCertificates({ cert: caLeaf.certPem, key: caLeaf.keyPem });
    doors.setLetsEncrypt({ cert: le.certPem, key: le.keyPem, notAfter: new Date(Date.now() + 60 * DAY_MS) });

    // The private mode: the node had a Let's Encrypt certificate, and the owner switched away.
    if (mode === 'private') doors.setLetsEncrypt(null);

    const ports = {} as Record<DoorKind, number>;

    for (const kind of ['public', 'admin'] as const) {
      const door = createServer({ ...DOOR_TLS_OPTIONS, ...doors.httpsOptions(kind) }, (_req, res) => res.end('ok'));
      await new Promise<void>((resolve) => door.listen(0, '127.0.0.1', resolve));
      doors.attach(door, kind);
      doorServers.push(door);
      ports[kind] = (door.address() as AddressInfo).port;
    }

    if (mode === 'easy, during a CA overlap') doors.setOverlapChain(overlapCopy);

    return { ports, caLeaf: caLeaf.certPem, le: le.certPem, overlapCopy };
  }

  // The fingerprints of the certificates the door sends: the leaf first, then the rest of the chain.
  function chainFor(port: number, servername?: string): Promise<string[]> {
    return new Promise((resolve, reject) => {
      const socket = connect({ host: '127.0.0.1', port, servername, rejectUnauthorized: false }, () => {
        const chain: string[] = [];

        for (let c = socket.getPeerCertificate(true); c?.fingerprint256; c = c.issuerCertificate) {
          if (chain.includes(c.fingerprint256)) break;

          chain.push(c.fingerprint256);
        }

        socket.end();
        resolve(chain);
      });
      socket.on('error', reject);
    });
  }

  const fp = (pem: string) => new X509Certificate(pem).fingerprint256;

  for (const mode of ['easy', 'private', 'easy, during a CA overlap'] as const) {
    test(`in the ${mode} mode`, async () => {
      const { ports, caLeaf, le, overlapCopy } = await startDoors(mode);

      for (const kind of ['public', 'admin'] as const) {
        for (const name of NAMES) {
          const chain = await chainFor(ports[kind], name.servername);
          const getsLe = name.duck && mode !== 'private';
          const getsCopy = !getsLe && kind === 'public' && mode === 'easy, during a CA overlap';
          const where = `${kind} door, ${name.label}`;

          expect(chain[0], where).toBe(fp(getsLe ? le : caLeaf));
          expect(chain.includes(fp(overlapCopy)), where).toBe(getsCopy);
        }
      }
    });
  }
});
