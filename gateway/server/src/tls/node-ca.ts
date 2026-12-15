// The node CA: a post-quantum (ML-DSA-87) CA and leaf that the doors send only to friends'
// nodes, which ask for `<hash>.idknet` by name. Browsers can not use ML-DSA certificates,
// so they keep the P-384 personal CA (custom-ca.ts). Friends pin this CA from the card.
//
// @peculiar/x509 2.x can not sign with ML-DSA, and 3.x clashes with the 1.x copy that
// acme-client uses (one shared algorithm registry). So this file builds the certificate
// from its ASN.1 parts and signs it with Node's own ML-DSA.

import 'reflect-metadata';
import * as x509 from '@peculiar/x509';
import { AsnConvert } from '@peculiar/asn1-schema';
import {
  AlgorithmIdentifier,
  Certificate,
  Extension,
  Extensions,
  Name,
  SubjectPublicKeyInfo,
  TBSCertificate,
  Validity,
  Version,
} from '@peculiar/asn1-x509';
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from 'node:crypto';
import type { CertKeyPair } from './custom-ca.js';

// id-ml-dsa-87 (NIST CSOR). The algorithm identifier has no parameters.
const ML_DSA_87_OID = '2.16.840.1.101.3.4.3.19';
const ML_DSA_87_KEY_TYPE = 'ml-dsa-87';
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const SERIAL_NUMBER_BYTES = 16;
// Friends pin the CA, and the node re-signs nothing on its own, so the CA and the leaf
// last as long as the personal CA does. The leaf holds only the `.idknet` name, which
// never changes.
const NODE_CERT_VALIDITY_DAYS = 3650;

/**
 * Make a new node CA and its leaf for `<hash>.idknet`, both ML-DSA-87.
 * The doors send the leaf to friends' nodes; the card carries the CA for them to pin.
 * Used once per node, when the node first needs a node CA.
 *
 * @complexity O(1) plus two ML-DSA key generations and two signatures
 */
export function generateNodeCa(
  /** The node's `.idknet` name, such as "3f8a1c2b.idknet". */
  idknetName: string,
  /** Names the CA, so the owner can tell it apart from the personal CA. */
  nickname: string,
): { ca: CertKeyPair; leaf: CertKeyPair } {
  const now = new Date();
  const notAfter = new Date(now.getTime() + NODE_CERT_VALIDITY_DAYS * MS_PER_DAY);
  const caKeys = generateKeyPairSync(ML_DSA_87_KEY_TYPE);
  const leafKeys = generateKeyPairSync(ML_DSA_87_KEY_TYPE);
  const caName = new x509.Name(`CN=${escapeCn(nickname)} node CA`).toArrayBuffer();
  const caSpki = caKeys.publicKey.export({ type: 'spki', format: 'der' });
  const leafSpki = leafKeys.publicKey.export({ type: 'spki', format: 'der' });

  const caCert = buildCertificate({
    subject: caName,
    issuer: caName,
    spki: caSpki,
    issuerSpki: caSpki,
    signer: caKeys.privateKey,
    notBefore: now,
    notAfter,
    extensions: [
      new x509.BasicConstraintsExtension(true, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.keyCertSign | x509.KeyUsageFlags.cRLSign, true),
    ],
  });

  const leafCert = buildCertificate({
    subject: new x509.Name(`CN=${idknetName}`).toArrayBuffer(),
    issuer: caName,
    spki: leafSpki,
    issuerSpki: caSpki,
    signer: caKeys.privateKey,
    notBefore: now,
    notAfter,
    extensions: [
      new x509.BasicConstraintsExtension(false, undefined, true),
      new x509.KeyUsagesExtension(x509.KeyUsageFlags.digitalSignature, true),
      new x509.ExtendedKeyUsageExtension([x509.ExtendedKeyUsage.serverAuth], false),
      new x509.SubjectAlternativeNameExtension([{ type: 'dns', value: idknetName }], false),
    ],
  });

  return {
    ca: { certPem: caCert, keyPem: exportKeyPem(caKeys.privateKey) },
    leaf: { certPem: leafCert, keyPem: exportKeyPem(leafKeys.privateKey) },
  };
}

interface CertificateParts {
  subject: ArrayBuffer;
  issuer: ArrayBuffer;
  spki: Buffer;
  issuerSpki: Buffer;
  signer: KeyObject;
  notBefore: Date;
  notAfter: Date;
  extensions: x509.Extension[];
}

// Build the to-be-signed part, sign its DER with ML-DSA-87, and wrap both as a certificate.
function buildCertificate(parts: CertificateParts): string {
  const algorithm = new AlgorithmIdentifier({ algorithm: ML_DSA_87_OID });
  const extensions = new Extensions([
    ...parts.extensions.map((ext) => AsnConvert.parse(ext.rawData, Extension)),
    AsnConvert.parse(new x509.SubjectKeyIdentifierExtension(keyId(parts.spki)).rawData, Extension),
    AsnConvert.parse(new x509.AuthorityKeyIdentifierExtension(keyId(parts.issuerSpki)).rawData, Extension),
  ]);
  const tbs = new TBSCertificate({
    version: Version.v3,
    serialNumber: new Uint8Array(randomSerial()).buffer,
    signature: algorithm,
    issuer: AsnConvert.parse(parts.issuer, Name),
    validity: new Validity({ notBefore: parts.notBefore, notAfter: parts.notAfter }),
    subject: AsnConvert.parse(parts.subject, Name),
    subjectPublicKeyInfo: AsnConvert.parse(parts.spki, SubjectPublicKeyInfo),
    extensions,
  });
  const tbsDer = Buffer.from(AsnConvert.serialize(tbs));
  const signature = sign(null, tbsDer, parts.signer);
  const cert = new Certificate({
    tbsCertificate: tbs,
    signatureAlgorithm: algorithm,
    signatureValue: new Uint8Array(signature).buffer,
  });

  return toPem(Buffer.from(AsnConvert.serialize(cert)), 'CERTIFICATE');
}

// A positive serial in minimal DER: the top bit clear, so DER does not read it as
// negative, and the first byte not zero, because a leading zero byte before a byte
// below 0x80 is not minimal, and OpenSSL refuses the whole certificate.
function randomSerial(): Buffer {
  const serial = randomBytes(SERIAL_NUMBER_BYTES);
  serial[0] = serial[0] & 0x7f || 0x01;
  return serial;
}

// The key ID: SHA-1 of the public key, as RFC 5280 suggests. It links a leaf to its CA.
function keyId(spki: Buffer): string {
  return createHash('sha1').update(spki).digest('hex');
}

function exportKeyPem(key: KeyObject): string {
  return key.export({ type: 'pkcs8', format: 'pem' }) as string;
}

function toPem(der: Buffer, label: string): string {
  const lines = der.toString('base64').match(/.{1,64}/g) ?? [];
  return `-----BEGIN ${label}-----\n${lines.join('\n')}\n-----END ${label}-----\n`;
}

// A nickname is free text; keep it from breaking the name syntax.
function escapeCn(value: string): string {
  return value.replace(/[,+="\\<>;#]/g, '');
}

// Implementation details exposed for unit testing (see CLAUDE.md _test pattern).
export const _test = { randomSerial };
