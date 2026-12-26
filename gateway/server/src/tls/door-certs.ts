// Which certificate a door sends. The personal-CA certificate is the default, so a caller
// that asks for no name (a browser on an IP address) gets it. A friend's node asks for
// `node.<hash>.idknet`, and gets the node leaf (ML-DSA-87), which chains to the node CA in this
// node's card. A caller that asks for a name on the Let's Encrypt certificate (a browser
// on the Duck DNS name) gets that one, so it needs no CA installed. In the easy mode, a
// caller that asks for an app's public name (`<app>.<duck>.duckdns.org`) gets the Let's
// Encrypt wildcard for `*.<duck>.duckdns.org`.
//
// Both doors share one set, so a renewed Let's Encrypt certificate or a re-signed
// personal-CA certificate reaches both at once, with no restart. New connections get the
// new certificate; open ones keep the old one until they reconnect.
//
// After the owner replaces the CA, the public door also sends the old CA's signed copy of
// the new CA, so a friend or phone that trusts only the old CA still connects. The admin
// door never sends it: a device at home that misses the new CA shows the problem at once.
//
// Node sends a certificate picked by name only when its key type matches the default's:
// an RSA one picked next to an EC default is silently replaced by the default. The
// personal-CA default is always EC, so Let's Encrypt certificates use EC keys too. An
// ML-DSA-87 leaf is not affected: Node 24 sends it next to the EC default (node-ca.test.ts).

import { createSecureContext, type SecureContext, type Server as TlsServer } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { DOOR_TLS_OPTIONS } from './policy.js';

export interface DoorCert {
  cert: string;
  key: string;
}

export interface LetsEncryptDoorCert extends DoorCert {
  notAfter: Date;
}

/** The node leaf, and the one name it is for: `node.<hash>.idknet`. */
export interface NodeLeafDoorCert extends DoorCert {
  servername: string;
}

export type DoorSniCallback = (servername: string, callback: (err: Error | null, ctx?: SecureContext) => void) => void;

/** public: the door friends and phones on the road call. admin: the LAN-only door. apps: the public apps door. */
export type DoorKind = 'public' | 'admin' | 'apps';

export interface DoorCertificates {
  /** Options for an HTTPS door: the personal-CA certificate as default, plus the name check. */
  httpsOptions(door: DoorKind): DoorCert & { SNICallback: DoorSniCallback };
  /** During the overlap, the old CA's signed copy of the new CA, sent on the public door. Null ends it. */
  setOverlapChain(crossSignedPem: string | null): void;
  /** Send the node leaf to friends' nodes that ask for `node.<hash>.idknet`. */
  setNodeLeaf(cert: NodeLeafDoorCert): void;
  /** Send this Let's Encrypt certificate to callers that ask for one of its names. Null stops it. */
  setLetsEncrypt(cert: LetsEncryptDoorCert | null): void;
  /** Send this Let's Encrypt wildcard to callers that ask for an app's public name. Null stops it. */
  setLetsEncryptWildcard(cert: LetsEncryptDoorCert | null): void;
  /** Swap the default, the personal-CA certificate, on every running door. The name check stays. */
  setDefault(cert: DoorCert): void;
  /** Register a running door, so setDefault and setOverlapChain reach it. */
  attach(server: DoorServer, door: DoorKind): void;
}

/** A running door: a TLS server, and for HTTPS, a way to close idle connections. */
export type DoorServer = Pick<TlsServer, 'setSecureContext'> & { closeIdleConnections?(): void };

interface LetsEncryptContext {
  x509: X509Certificate;
  notAfter: Date;
  context: SecureContext;
}

/**
 * A Let's Encrypt certificate ready for the name check, or null.
 *
 * @complexity O(1) plus one certificate parse
 */
function _letsEncryptContext(cert: LetsEncryptDoorCert | null): LetsEncryptContext | null {
  return cert
    ? {
        x509: new X509Certificate(cert.cert),
        notAfter: cert.notAfter,
        // A context picked by name gets the door rules too.
        context: createSecureContext({ ...DOOR_TLS_OPTIONS, cert: cert.cert, key: cert.key }),
      }
    : null;
}

/**
 * Tell if a certificate that has not run out covers the name. A wildcard covers one label
 * only: `*.alice.duckdns.org` covers `social.alice.duckdns.org`, not `alice.duckdns.org`
 * and not `a.b.alice.duckdns.org`.
 *
 * @complexity O(s) where s is the number of names on the certificate
 */
function _covers(le: LetsEncryptContext | null, servername: string): le is LetsEncryptContext {
  return le !== null && le.notAfter.getTime() > Date.now() && le.x509.checkHost(servername) !== undefined;
}

/**
 * Hold the certificates for both doors, and pick one per call by the name the caller asks for.
 * Used by the entry point to build the doors, and by the Let's Encrypt renewal loop.
 *
 * @complexity O(1) per call, plus up to two name checks against the Let's Encrypt certificates
 */
export function createDoorCertificates(initialDefault: DoorCert): DoorCertificates {
  let defaultCert = initialDefault;
  let letsEncrypt: LetsEncryptContext | null = null;
  let letsEncryptWildcard: LetsEncryptContext | null = null;
  let nodeLeaf: { servername: string; context: SecureContext } | null = null;
  let overlapChain: string | null = null;
  const doors: { server: DoorServer; kind: DoorKind }[] = [];

  // The certificate a door sends by default: on the public door during the overlap, the
  // leaf followed by the old CA's copy of the new CA.
  const defaultFor = (kind: DoorKind): DoorCert =>
    kind === 'public' && overlapChain
      ? { cert: `${defaultCert.cert.trimEnd()}\n${overlapChain}`, key: defaultCert.key }
      : defaultCert;

  // setSecureContext builds a new context from these options only, so the door rules go
  // in again. The door keeps its name check. Idle connections still carry the old
  // certificate, so close them: the next call meets the new one at once, not minutes later.
  const apply = (door: { server: DoorServer; kind: DoorKind }) => {
    door.server.setSecureContext({ ...DOOR_TLS_OPTIONS, ...defaultFor(door.kind) });
    door.server.closeIdleConnections?.();
  };

  const pick: DoorSniCallback = (servername, callback) => {
    if (nodeLeaf && servername === nodeLeaf.servername) {
      callback(null, nodeLeaf.context);
      return;
    }

    // The certificate for the Duck DNS name and the admin name comes first, so those names
    // keep the certificate they had before the wildcard.
    for (const le of [letsEncrypt, letsEncryptWildcard]) {
      if (_covers(le, servername)) {
        callback(null, le.context);
        return;
      }
    }

    // No context: the door sends its default, the personal-CA certificate.
    callback(null);
  };

  return {
    httpsOptions(door) {
      return { ...defaultFor(door), SNICallback: pick };
    },

    setOverlapChain(crossSignedPem) {
      overlapChain = crossSignedPem;

      for (const door of doors) {
        if (door.kind === 'public') apply(door);
      }
    },

    setNodeLeaf(cert) {
      nodeLeaf = {
        servername: cert.servername,
        context: createSecureContext({ ...DOOR_TLS_OPTIONS, cert: cert.cert, key: cert.key }),
      };
    },

    setLetsEncrypt(cert) {
      letsEncrypt = _letsEncryptContext(cert);
    },

    setLetsEncryptWildcard(cert) {
      letsEncryptWildcard = _letsEncryptContext(cert);
    },

    setDefault(cert) {
      defaultCert = cert;
      doors.forEach(apply);
    },

    attach(server, kind) {
      doors.push({ server, kind });
    },
  };
}
