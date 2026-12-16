import { test, expect } from 'vitest';
import { generateSelfSignedCert, computeCertFingerprint } from './tls-cert.js';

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
