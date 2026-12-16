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
import { AsnConvert } from '@peculiar/asn1-schema';
import {
  GeneralName,
  GeneralSubtree,
  GeneralSubtrees,
  NameConstraints,
  id_ce_nameConstraints,
} from '@peculiar/asn1-x509';
import { webcrypto } from 'node:crypto';
import { isIP } from 'node:net';
import { pemToDer, pkcs8ToPem } from '../crypto/tls-cert.js';

x509.cryptoProvider.set(webcrypto as Crypto);
// Node's WebCrypto, typed as the DOM's, the same types @peculiar/x509 uses.
const subtle = (webcrypto as unknown as Crypto).subtle;

// New CAs use P-384. A node keeps an older P-256 CA until the owner replaces it, so signing
// takes the curve and hash from the CA's own key.
export type CaCurve = 'P-256' | 'P-384';
const NEW_CA_CURVE: CaCurve = 'P-384';
const HASH_FOR_CURVE: Record<CaCurve, string> = { 'P-256': 'SHA-256', 'P-384': 'SHA-384' };
// A short random code in each CA name. Two CAs with one name break a cross-signed chain.
const CA_NAME_CODE_BYTES = 2;
// The organization in each CA's subject. Android lists a CA by its organization, with the
// name below it, so idk-net CAs group together. iOS and macOS show only the name.
const CA_ORGANIZATION = 'idk-net';
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SERIAL_NUMBER_BYTES = 16;

// A custom root is a long-lived trust anchor — installing it is a deliberate,
// once-per-device act, so a decade of validity avoids surprise re-installs.
const CA_VALIDITY_DAYS = 3650;
// Leaf certs are re-signed with no user action (on IP change or annually), so keep
// them short. 397 days is the public-cert ceiling; comfortable here too.
const LEAF_VALIDITY_DAYS = 397;

// The DNS names a new CA may sign: every `.idknet` name (your own, and friends' names for the
// planned relay), localhost, and LAN names. Your devices refuse any other DNS name from this CA,
// so a stolen CA key can not fake a real website. IP addresses are not limited, because the
// public IP changes on the road. Written with no leading dot, the RFC 5280 form.
const PERMITTED_DNS_NAMES = ['idknet', 'localhost', 'local', 'home.arpa'];

/**
 * Check that a DNS name is inside the CA's name limit: one of the permitted names, or a name
 * under one. A wildcard is checked by the part after `*.`.
 * Used to keep names outside the limit off a leaf, because one such name makes devices
 * refuse the whole leaf.
 *
 * @complexity O(1)
 */
export function dnsNameAllowed(name: string): boolean {
  const lower = name.toLowerCase().replace(/^\*\./, '');
  return PERMITTED_DNS_NAMES.some((base) => lower === base || lower.endsWith(`.${base}`));
}

// The name limit as a critical extension: a device that can not read it must refuse the CA.
function nameLimitExtension(): x509.Extension {
  const limit = new NameConstraints({
    permittedSubtrees: new GeneralSubtrees(
      PERMITTED_DNS_NAMES.map((name) => new GeneralSubtree({ base: new GeneralName({ dNSName: name }) })),
    ),
  });
  return new x509.Extension(id_ce_nameConstraints, true, AsnConvert.serialize(limit));
}

export interface CertKeyPair {
  /** PEM-encoded X.509 certificate. */
  certPem: string;
  /** PEM-encoded PKCS#8 private key (plaintext — caller encrypts at rest). */
  keyPem: string;
}

function randomHex(bytes: number): string {
  return Array.from(webcrypto.getRandomValues(new Uint8Array(bytes)))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomSerial(): string {
  return randomHex(SERIAL_NUMBER_BYTES);
}

function curveOf(cert: x509.X509Certificate): CaCurve {
  const curve = (cert.publicKey.algorithm as EcKeyAlgorithm).namedCurve;

  if (curve !== 'P-256' && curve !== 'P-384') {
    throw new Error(`Unsupported CA key type: ${curve}`);
  }

  return curve;
}

async function exportKeyPem(privateKey: CryptoKey): Promise<string> {
  const pkcs8 = await subtle.exportKey('pkcs8', privateKey);
  return pkcs8ToPem(new Uint8Array(pkcs8));
}

/**
 * Generate a self-signed X.509 CA (ECDSA P-384) the gateway signs its own leaf certs
 * with. cA=true + keyCertSign is what makes browsers accept its signatures once the
 * CA is installed in the device trust store. Its name gets the year and a random code,
 * so no two CAs share a name. Called at first boot.
 *
 * @complexity O(1) plus keypair generation
 */
export async function generateCa(
  commonName: string,
  /** Only tests pass P-256, to stand in for an older CA. */
  curve: CaCurve = NEW_CA_CURVE,
  /** Only tests pass false, to stand in for a CA made before the name limit. */
  nameLimit = true,
): Promise<CertKeyPair> {
  const keys = await subtle.generateKey({ name: 'ECDSA', namedCurve: curve }, true, ['sign', 'verify']);
  const notBefore = new Date();
  const notAfter = new Date(notBefore.getTime() + CA_VALIDITY_DAYS * MS_PER_DAY);
  const name = `${commonName} ${notBefore.getUTCFullYear()} ${randomHex(CA_NAME_CODE_BYTES)}`;

  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: randomSerial(),
    name: `CN=${name}, O=${CA_ORGANIZATION}`,
    notBefore,
    notAfter,
    signingAlgorithm: { name: 'ECDSA', hash: HASH_FOR_CURVE[curve] },
    keys,
    extensions: [
      // cA=true, critical. Never set a pathLen: it would break a cross-signed chain when
      // the owner replaces this CA.
      new x509.BasicConstraintsExtension(true, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
      await x509.SubjectKeyIdentifierExtension.create(keys.publicKey),
      ...(nameLimit ? [nameLimitExtension()] : []),
    ],
  });

  return { certPem: cert.toString('pem'), keyPem: await exportKeyPem(keys.privateKey) };
}

export interface CaDescription {
  keyType: CaCurve;
  notBefore: Date;
  notAfter: Date;
  /** True when the CA limits the DNS names it may sign (see PERMITTED_DNS_NAMES). */
  hasNameLimit: boolean;
}

/**
 * Read a CA certificate's key type and dates, for the CA panel in Settings.
 *
 * @complexity O(n) in the certificate size
 */
export function describeCa(certPem: string): CaDescription {
  const cert = new x509.X509Certificate(certPem);
  return {
    keyType: curveOf(cert),
    notBefore: cert.notBefore,
    notAfter: cert.notAfter,
    hasNameLimit: cert.extensions.some((ext) => ext.type === id_ce_nameConstraints),
  };
}

/** Split reachable addresses into SAN entries, classifying each as an IP literal or DNS name. */
function toSanEntries(addresses: string[]): x509.JsonGeneralName[] {
  const seen = new Set<string>();

  return addresses
    .map((a) => a.trim())
    .filter((a) => a.length > 0 && !seen.has(a) && seen.add(a))
    .map((a) => ({ type: isIP(a) ? 'ip' : 'dns', value: a }) as x509.JsonGeneralName);
}

// Point a leaf at its CA's key ID, but only when the CA has one. An older CA has none, and a
// key ID that matches nothing breaks the chain check.
async function authorityKeyId(caCert: x509.X509Certificate): Promise<x509.Extension[]> {
  const caKeyId = caCert.getExtension(x509.SubjectKeyIdentifierExtension)?.keyId;
  return caKeyId ? [new x509.AuthorityKeyIdentifierExtension(caKeyId)] : [];
}

/**
 * Sign a short-lived leaf cert (fresh keypair on the CA's own curve) with the custom CA,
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
  const curve = curveOf(caCert);
  const ecdsa = { name: 'ECDSA', namedCurve: curve };
  const caPrivateKey = await subtle.importKey('pkcs8', new Uint8Array(pemToDer(options.caKeyPem)), ecdsa, false, [
    'sign',
  ]);

  const leafKeys = await subtle.generateKey(ecdsa, true, ['sign', 'verify']);
  const notBefore = new Date();
  const notAfter = new Date(notBefore.getTime() + LEAF_VALIDITY_DAYS * MS_PER_DAY);

  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: randomSerial(),
    subject: `CN=${options.commonName}`,
    issuer: caCert.subject,
    notBefore,
    notAfter,
    signingAlgorithm: { name: 'ECDSA', hash: HASH_FOR_CURVE[curve] },
    publicKey: leafKeys.publicKey,
    signingKey: caPrivateKey,
    extensions: [
      new x509.BasicConstraintsExtension(false),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature | x509.KeyUsageFlags.keyEncipherment),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth, x509.ExtendedKeyUsage.clientAuth]),
      new x509.SubjectAlternativeNameExtension(toSanEntries(options.sans)),
      ...(await authorityKeyId(caCert)),
    ],
  });

  return { certPem: cert.toString('pem'), keyPem: await exportKeyPem(leafKeys.privateKey) };
}

/**
 * Sign a copy of a new CA with the old CA, for the overlap after the owner replaces the CA.
 * The copy has the new CA's name and key, so a leaf signed by the new CA chains through it
 * to the old CA. A caller that trusts only the old CA still connects. It ends when the
 * overlap ends, and never after the old CA. Used by the switch, and to extend the overlap.
 *
 * @complexity O(1) plus one signature
 */
export async function crossSignCa(options: {
  newCaCertPem: string;
  oldCaCertPem: string;
  oldCaKeyPem: string;
  /** Capped at the old CA's own end date. */
  notAfter: Date;
}): Promise<string> {
  const newCa = new x509.X509Certificate(options.newCaCertPem);
  const oldCa = new x509.X509Certificate(options.oldCaCertPem);
  const curve = curveOf(oldCa);
  const oldKey = await subtle.importKey(
    'pkcs8',
    new Uint8Array(pemToDer(options.oldCaKeyPem)),
    { name: 'ECDSA', namedCurve: curve },
    false,
    ['sign'],
  );
  const notAfter = new Date(Math.min(options.notAfter.getTime(), oldCa.notAfter.getTime()));
  const newKeyId = newCa.getExtension(x509.SubjectKeyIdentifierExtension);
  // The copy carries the new CA's name limit, so a leaf that chains through it obeys the same limit.
  const nameLimit = newCa.extensions.find((ext) => ext.type === id_ce_nameConstraints);

  const cert = await x509.X509CertificateGenerator.create({
    serialNumber: randomSerial(),
    subject: newCa.subject,
    issuer: oldCa.subject,
    notBefore: new Date(),
    notAfter,
    signingAlgorithm: { name: 'ECDSA', hash: HASH_FOR_CURVE[curve] },
    publicKey: newCa.publicKey,
    signingKey: oldKey,
    extensions: [
      // The same rules as the new CA itself: a CA, with no path length limit.
      new x509.BasicConstraintsExtension(true, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
      ...(newKeyId ? [newKeyId] : []),
      ...(nameLimit ? [nameLimit] : []),
      ...(await authorityKeyId(oldCa)),
    ],
  });

  return cert.toString('pem');
}
