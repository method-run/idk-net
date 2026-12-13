// Which certificate a door sends. The personal-CA certificate is the default, so a caller
// that asks for no name (a browser on an IP address) or for `<hash>.idknet` (a friend's
// node) gets it. A caller that asks for a name on the Let's Encrypt certificate (a browser
// on the Duck DNS name) gets that one instead, so it needs no CA installed.
//
// Both doors share one set, so a renewed Let's Encrypt certificate reaches both at once.
//
// Node sends a certificate picked by name only when its key type matches the default's:
// an RSA one picked next to an EC default is silently replaced by the default. The
// personal-CA default is always EC, so Let's Encrypt certificates use EC keys too.

import { createSecureContext, type SecureContext } from 'node:tls';
import { X509Certificate } from 'node:crypto';
import { DOOR_TLS_OPTIONS } from './policy.js';

export interface DoorCert {
  cert: string;
  key: string;
}

export interface LetsEncryptDoorCert extends DoorCert {
  notAfter: Date;
}

export type DoorSniCallback = (servername: string, callback: (err: Error | null, ctx?: SecureContext) => void) => void;

export interface DoorCertificates {
  /** Options for an HTTPS door: the personal-CA certificate as default, plus the name check. */
  httpsOptions(): DoorCert & { SNICallback: DoorSniCallback };
  /** Send this Let's Encrypt certificate to callers that ask for one of its names. Null stops it. */
  setLetsEncrypt(cert: LetsEncryptDoorCert | null): void;
}

interface LetsEncryptContext {
  x509: X509Certificate;
  notAfter: Date;
  context: SecureContext;
}

/**
 * Hold the certificates for both doors, and pick one per call by the name the caller asks for.
 * Used by the entry point to build the doors, and by the Let's Encrypt renewal loop.
 *
 * @complexity O(1) per call, plus one name check against the Let's Encrypt certificate
 */
export function createDoorCertificates(defaultCert: DoorCert): DoorCertificates {
  let letsEncrypt: LetsEncryptContext | null = null;

  const pick: DoorSniCallback = (servername, callback) => {
    const le = letsEncrypt;

    if (le && le.notAfter.getTime() > Date.now() && le.x509.checkHost(servername) !== undefined) {
      callback(null, le.context);
      return;
    }

    // No context: the door sends its default, the personal-CA certificate.
    callback(null);
  };

  return {
    httpsOptions() {
      return { ...defaultCert, SNICallback: pick };
    },

    setLetsEncrypt(cert) {
      letsEncrypt = cert
        ? {
            x509: new X509Certificate(cert.cert),
            notAfter: cert.notAfter,
            // A context picked by name gets the door rules too.
            context: createSecureContext({ ...DOOR_TLS_OPTIONS, cert: cert.cert, key: cert.key }),
          }
        : null;
    },
  };
}
