// Custom-CA TLS path: the gateway acts as its own tiny certificate authority so a
// device that trusts the CA once (installed at home, deliberately) then trusts every
// per-IP leaf the gateway serves — no re-trusting on each ISP IP rotation. The CA
// private key lives encrypted at rest on the node (see identity service); this module
// is the pure crypto: generate the CA, and sign short-lived leaf certs for the
// addresses the gateway is currently reachable at.
//
// This is the "personal CA" path from the trusted-devices design. The Duck DNS +
// Let's Encrypt path remains the more security-conscious alternative (no custom root
// in the device trust store) — admin's choice, both supported.

import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import { webcrypto } from 'node:crypto';
import { isIP } from 'node:net';
import { pemToDer, pkcs8ToPem } from '../crypto/tls-cert.js';

x509.cryptoProvider.set(webcrypto as Crypto);

const ECDSA_P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SIGNING_ALGORITHM = { name: 'ECDSA', hash: 'SHA-256' } as const;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SERIAL_NUMBER_BYTES = 16;

// A custom root is a long-lived trust anchor — installing it is a deliberate,
// once-per-device act, so a decade of validity avoids surprise re-installs.
const CA_VALIDITY_DAYS = 3650;
// Leaf certs are re-signed with no user action (on IP change or annually), so keep
// them short. 397 days is the public-cert ceiling; comfortable here too.
const LEAF_VALIDITY_DAYS = 397;

export interface CertKeyPair {
  /** PEM-encoded X.509 certificate. */
  certPem: string;
  /** PEM-encoded PKCS#8 private key (plaintext — caller encrypts at rest). */
  keyPem: string;
}

function randomSerial(): string {
  return Array.from(webcrypto.getRandomValues(new Uint8Array(SERIAL_NUMBER_BYTES)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function exportKeyPem(privateKey: CryptoKey): Promise<string> {
  const pkcs8 = await webcrypto.subtle.exportKey('pkcs8', privateKey);
  return pkcs8ToPem(new Uint8Array(pkcs8));
}

/**
 * Generate a self-signed X.509 CA (ECDSA P-256) the gateway signs its own leaf certs
 * with. cA=true + keyCertSign is what makes browsers accept its signatures once the
 * CA is installed in the device trust store. Called once, at first boot.
 *
 * @complexity O(1) plus keypair generation
 */
export async function generateCa(commonName: string): Promise<CertKeyPair> {
  const keys = await webcrypto.subtle.generateKey(ECDSA_P256, true, ['sign', 'verify']);
  const notBefore = new Date();
  const notAfter = new Date(notBefore.getTime() + CA_VALIDITY_DAYS * MS_PER_DAY);

  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: randomSerial(),
    name: `CN=${commonName}`,
    notBefore,
    notAfter,
    signingAlgorithm: SIGNING_ALGORITHM,
    keys,
    extensions: [
      // cA=true, critical. No pathLen constraint: this root only signs leaves.
      new x509.BasicConstraintsExtension(true, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
    ],
  });

  return { certPem: cert.toString('pem'), keyPem: await exportKeyPem(keys.privateKey) };
}

/** Split reachable addresses into SAN entries, classifying each as an IP literal or DNS name. */
function toSanEntries(addresses: string[]): x509.JsonGeneralName[] {
  const seen = new Set<string>();

  return addresses
    .map((a) => a.trim())
    .filter((a) => a.length > 0 && !seen.has(a) && seen.add(a))
    .map((a) => ({ type: isIP(a) ? 'ip' : 'dns', value: a }) as x509.JsonGeneralName);
}

/**
 * Sign a short-lived leaf cert (fresh ECDSA P-256 keypair) with the custom CA,
 * carrying the given addresses as Subject Alternative Names. This is the cert the
 * gateway actually serves; it's re-signed when the public IP changes. Because it
 * chains to a CA the device already trusts, there's no browser warning.
 *
 * @complexity O(1) plus keypair generation
 */
export async function signLeaf(options: {
  caCertPem: string;
  caKeyPem: string;
  commonName: string;
  /** Hostnames and/or IP literals the gateway is reachable at (localhost, LAN IP, public IP, Duck DNS host). */
  sans: string[];
}): Promise<CertKeyPair> {
  const caCert = new x509.X509Certificate(options.caCertPem);
  const caPrivateKey = await webcrypto.subtle.importKey(
    'pkcs8',
    pemToDer(options.caKeyPem),
    ECDSA_P256,
    false,
    ['sign'],
  );

  const leafKeys = await webcrypto.subtle.generateKey(ECDSA_P256, true, ['sign', 'verify']);
  const notBefore = new Date();
  const notAfter = new Date(notBefore.getTime() + LEAF_VALIDITY_DAYS * MS_PER_DAY);

  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: randomSerial(),
    subject: `CN=${options.commonName}`,
    issuer: caCert.subject,
    notBefore,
    notAfter,
    signingAlgorithm: SIGNING_ALGORITHM,
    publicKey: leafKeys.publicKey,
    signingKey: caPrivateKey,
    extensions: [
      new x509.BasicConstraintsExtension(false),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth, x509.ExtendedKeyUsage.clientAuth]),
      new x509.SubjectAlternativeNameExtension(toSanEntries(options.sans)),
    ],
  });

  return { certPem: cert.toString('pem'), keyPem: await exportKeyPem(leafKeys.privateKey) };
}
