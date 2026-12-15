// @peculiar/x509 depends on tsyringe, which requires reflect-metadata to be
// loaded before its decorators evaluate. Import here so consumers of this
// module don't need to remember the polyfill.
import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import { webcrypto, createHash } from 'node:crypto';
import type { TLSSocket } from 'node:tls';

x509.cryptoProvider.set(webcrypto as Crypto);
// Node's WebCrypto, typed as the DOM's, the same types @peculiar/x509 uses.
const subtle = (webcrypto as unknown as Crypto).subtle;

const ECDSA_P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGNING_ALGORITHM = { name: 'ECDSA', hash: 'SHA-256' } as const;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SERIAL_NUMBER_BYTES = 16;

// Consider alternatives if vulnerabilities are discovered or compliance requires.
const FINGERPRINT_HASH_ALGORITHM = 'sha256';

// RFC 7468 conventional PEM line wrap width.
const PEM_LINE_WIDTH = 64;

export interface SelfSignedCert {
  certPem: string;
  keyPem: string;
}

/**
 * Generate a self-signed X.509 certificate with an ECDSA P-256 keypair.
 * Used by the identity service to mint the node's TLS material at first boot.
 *
 * @complexity O(1) plus keypair generation cost
 */
export async function generateSelfSignedCert(options: {
  commonName: string;
  validityDays: number;
}): Promise<SelfSignedCert> {
  const keys = await subtle.generateKey(ECDSA_P256, true, ['sign', 'verify']);
  const notBefore = new Date();
  const notAfter = new Date(notBefore.getTime() + options.validityDays * MS_PER_DAY);

  const serialNumber = Array.from(webcrypto.getRandomValues(new Uint8Array(SERIAL_NUMBER_BYTES)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber,
    name: `CN=${options.commonName}`,
    notBefore,
    notAfter,
    signingAlgorithm: SIGNING_ALGORITHM,
    keys,
    extensions: [
      new x509.BasicConstraintsExtension(false),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth, x509.ExtendedKeyUsage.clientAuth]),
    ],
  });

  const certPem = cert.toString('pem');
  const pkcs8 = await subtle.exportKey('pkcs8', keys.privateKey);
  const keyPem = pkcs8ToPem(new Uint8Array(pkcs8));

  return { certPem, keyPem };
}

/**
 * Compute the SHA-256 fingerprint of a PEM-encoded X.509 certificate.
 * Returns lowercase hex without colons - matches the format used in contact cards.
 *
 * @complexity O(n) where n is cert DER length
 */
export function computeCertFingerprint(certPem: string): string {
  const der = pemToDer(certPem);
  return createHash(FINGERPRINT_HASH_ALGORITHM).update(der).digest('hex');
}

/**
 * Verify the leaf certificate fingerprint of an established TLS socket
 * against an expected SHA-256 (lowercase hex). Throws on mismatch.
 * Used by the outbound proxy to pin peer certs without CA chain validation.
 *
 * @complexity O(n) where n is leaf cert DER length
 */
export function verifyPinnedFingerprint(socket: TLSSocket, expectedFingerprint: string): void {
  const peerCert = socket.getPeerCertificate(false);

  if (!peerCert || !peerCert.raw) {
    throw new Error('No peer certificate available');
  }

  const actual = createHash(FINGERPRINT_HASH_ALGORITHM).update(peerCert.raw).digest('hex');

  if (actual !== expectedFingerprint) {
    throw new Error(`TLS fingerprint mismatch: expected ${expectedFingerprint}, got ${actual}`);
  }
}

/** Decode a PEM block's base64 body to DER bytes. Shared by the custom-CA module. */
export function pemToDer(pem: string): Buffer {
  const body = pem
    .replace(/-----BEGIN [^-]+-----/, '')
    .replace(/-----END [^-]+-----/, '')
    .replace(/\s+/g, '');
  return Buffer.from(body, 'base64');
}

/** Wrap DER PKCS#8 private-key bytes as a PEM string. Shared by the custom-CA module. */
export function pkcs8ToPem(der: Uint8Array): string {
  const base64 = Buffer.from(der).toString('base64');
  const wrapPattern = new RegExp(`.{1,${PEM_LINE_WIDTH}}`, 'g');
  const wrapped = base64.match(wrapPattern)?.join('\n') ?? base64;
  return `-----BEGIN PRIVATE KEY-----\n${wrapped}\n-----END PRIVATE KEY-----\n`;
}
