import 'reflect-metadata'; // must load before @peculiar/x509 (tsyringe) — see custom-ca.ts
import { test, expect } from 'vitest';
import * as x509 from '@peculiar/x509';
import { generateCa, signLeaf } from './custom-ca.js';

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
