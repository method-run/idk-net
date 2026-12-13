import 'reflect-metadata'; // must load before @peculiar/x509 (tsyringe) — see custom-ca.ts
import { test, expect } from 'vitest';
import * as x509 from '@peculiar/x509';
import { generateCa, signLeaf, describeCa } from './custom-ca.js';
import { webcrypto } from 'node:crypto';

test('generateCa produces a self-signed CA certificate (cA=true)', async () => {
  const ca = await generateCa('idk-net personal CA');
  const cert = new x509.X509Certificate(ca.certPem);

  expect(cert.getExtension(x509.BasicConstraintsExtension)?.ca).toBe(true);
  // Self-signed: issuer === subject, verifies against its own key.
  expect(cert.issuer).toBe(cert.subject);
  expect(await cert.verify({ publicKey: cert.publicKey, signatureOnly: true })).toBe(true);
  expect(ca.keyPem).toContain('BEGIN PRIVATE KEY');
});

test('signLeaf issues a leaf that chains to the CA and carries the SANs', async () => {
  const ca = await generateCa('idk-net personal CA');
  const leaf = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: 'my-node.idknet',
    sans: ['localhost', '127.0.0.1', '192.168.1.50', '203.0.113.9', 'mynode.duckdns.org'],
  });

  const caCert = new x509.X509Certificate(ca.certPem);
  const leafCert = new x509.X509Certificate(leaf.certPem);

  // Signed BY the CA (verifies against the CA public key)...
  expect(await leafCert.verify({ publicKey: caCert.publicKey, signatureOnly: true })).toBe(true);
  // ...and issued by the CA, not self-signed.
  expect(leafCert.issuer).toBe(caCert.subject);
  expect(leafCert.subject).not.toBe(caCert.subject);
  // Not a CA itself.
  expect(leafCert.getExtension(x509.BasicConstraintsExtension)?.ca).toBe(false);

  // SANs: IP literals classified as IP, hostnames as DNS.
  const names = leafCert.getExtension(x509.SubjectAlternativeNameExtension)!.names.toJSON();
  const ips = names.filter((n) => n.type === 'ip').map((n) => n.value);
  const dns = names.filter((n) => n.type === 'dns').map((n) => n.value);
  expect(ips).toEqual(expect.arrayContaining(['127.0.0.1', '192.168.1.50', '203.0.113.9']));
  expect(dns).toEqual(expect.arrayContaining(['localhost', 'mynode.duckdns.org']));
});

test('signLeaf de-duplicates and ignores blank SAN entries', async () => {
  const ca = await generateCa('idk-net personal CA');
  const leaf = await signLeaf({
    caCertPem: ca.certPem,
    caKeyPem: ca.keyPem,
    commonName: 'n',
    sans: ['localhost', 'localhost', '', '  '],
  });

  const names = new x509.X509Certificate(leaf.certPem)
    .getExtension(x509.SubjectAlternativeNameExtension)!
    .names.toJSON();
  expect(names).toHaveLength(1);
  expect(names[0]).toMatchObject({ type: 'dns', value: 'localhost' });
});

test('a leaf signed by one CA does NOT verify against a different CA (forgery guard)', async () => {
  const caA = await generateCa('CA A');
  const caB = await generateCa('CA B');
  const leaf = await signLeaf({ caCertPem: caA.certPem, caKeyPem: caA.keyPem, commonName: 'n', sans: ['localhost'] });

  const leafCert = new x509.X509Certificate(leaf.certPem);
  const caBCert = new x509.X509Certificate(caB.certPem);
  expect(await leafCert.verify({ publicKey: caBCert.publicKey, signatureOnly: true })).toBe(false);
});

// --- P-384, unique names, and key IDs ---

function curveOf(certPem: string): string {
  return (new x509.X509Certificate(certPem).publicKey.algorithm as EcKeyAlgorithm).namedCurve;
}

// A CA made the way nodes made them before P-384: P-256, SHA-256, no key ID.
async function makeOldStyleCa(): Promise<{ certPem: string; keyPem: string }> {
  const keys = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '01',
    name: 'CN=old personal CA',
    notBefore: new Date(),
    notAfter: new Date(Date.now() + 3650 * 86_400_000),
    signingAlgorithm: { name: 'ECDSA', hash: 'SHA-256' },
    keys: keys as CryptoKeyPair,
    extensions: [
      new x509.BasicConstraintsExtension(true, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
    ],
  });
  const pkcs8 = Buffer.from(await webcrypto.subtle.exportKey('pkcs8', (keys as CryptoKeyPair).privateKey));
  const keyPem = `-----BEGIN PRIVATE KEY-----\n${pkcs8
    .toString('base64')
    .match(/.{1,64}/g)!
    .join('\n')}\n-----END PRIVATE KEY-----\n`;
  return { certPem: cert.toString('pem'), keyPem };
}

test('a new CA uses P-384, signed with SHA-384, with no path length limit', async () => {
  const ca = await generateCa('alice personal CA');
  const cert = new x509.X509Certificate(ca.certPem);

  expect(curveOf(ca.certPem)).toBe('P-384');
  expect((cert.signatureAlgorithm as EcdsaParams & { hash: Algorithm }).hash.name).toBe('SHA-384');
  // A path length limit on a root breaks a cross-signed path later.
  expect(cert.getExtension(x509.BasicConstraintsExtension)?.pathLength).toBeUndefined();
});

test('each new CA has its own name, with the year in it, and a subject key ID', async () => {
  const a = new x509.X509Certificate((await generateCa('alice personal CA')).certPem);
  const b = new x509.X509Certificate((await generateCa('alice personal CA')).certPem);
  const year = String(new Date().getUTCFullYear());

  expect(a.subject).toContain(`alice personal CA ${year}`);
  expect(a.subject).not.toBe(b.subject);
  expect(a.getExtension(x509.SubjectKeyIdentifierExtension)?.keyId).toMatch(/^[0-9a-f]+$/);
});

test('a leaf under a new CA uses P-384, and points to the CA by its key ID', async () => {
  const ca = await generateCa('alice personal CA');
  const leaf = await signLeaf({ caCertPem: ca.certPem, caKeyPem: ca.keyPem, commonName: 'n', sans: ['localhost'] });
  const caCert = new x509.X509Certificate(ca.certPem);
  const leafCert = new x509.X509Certificate(leaf.certPem);

  expect(curveOf(leaf.certPem)).toBe('P-384');
  expect(await leafCert.verify({ publicKey: caCert.publicKey, signatureOnly: true })).toBe(true);
  expect(leafCert.getExtension(x509.AuthorityKeyIdentifierExtension)?.keyId).toBe(
    caCert.getExtension(x509.SubjectKeyIdentifierExtension)?.keyId,
  );
});

test('a leaf under an old P-256 CA uses P-256, and has no authority key ID', async () => {
  const ca = await makeOldStyleCa();
  const leaf = await signLeaf({ caCertPem: ca.certPem, caKeyPem: ca.keyPem, commonName: 'n', sans: ['localhost'] });
  const leafCert = new x509.X509Certificate(leaf.certPem);

  expect(curveOf(leaf.certPem)).toBe('P-256');
  expect(
    await leafCert.verify({ publicKey: new x509.X509Certificate(ca.certPem).publicKey, signatureOnly: true }),
  ).toBe(true);
  expect(leafCert.getExtension(x509.AuthorityKeyIdentifierExtension)).toBeNull();
});

test('describeCa gives the key type and the dates', async () => {
  const ca = await generateCa('alice personal CA');
  const old = await makeOldStyleCa();

  const info = describeCa(ca.certPem);

  expect(info.keyType).toBe('P-384');
  expect(info.notAfter.getTime() - info.notBefore.getTime()).toBe(3650 * 86_400_000);
  expect(describeCa(old.certPem).keyType).toBe('P-256');
});
