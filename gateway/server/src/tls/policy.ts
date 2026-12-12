/**
 * TLS rules for the doors and for calls to a friend's node, in one place.
 * Post-quantum readiness follows the NSA advisory "Immediate Actions to Push Toward
 * Post-Quantum" (December 2026) and the hybrid key exchanges of RFC 10024.
 * See "Post-quantum cryptography" on docs/concerns/security.md.
 */

// TLS 1.2 chooses key exchange differently and has no post-quantum option in Node.
const MIN_TLS_VERSION = 'TLSv1.3';

// On calls to a friend's node, both ends run idk-net, so we offer only the hybrid
// SecP384r1MLKEM1024 (P-384 plus ML-KEM-1024, the CNSA 2.0 level), with no fallback.
// OpenSSL does not offer it by default, so the friend's door must name it too. We cannot
// call a friend's node on an older runtime (OpenSSL before 3.5) or an older idk-net.
const PEER_KEY_EXCHANGE_GROUPS = 'SecP384r1MLKEM1024';

// The doors answer friends' nodes and browsers. Browsers offer X25519MLKEM768 today.
// The doors keep classical groups as a fallback for now, so the public door still
// accepts a classical call from an old or changed node. Finite-field DH and X448 are
// left out.
const DOOR_KEY_EXCHANGE_GROUPS = 'SecP384r1MLKEM1024:X25519MLKEM768:X25519:P-256:P-384';

/** TLS options for every HTTPS door. Also passed again when a certificate is swapped in. */
export const DOOR_TLS_OPTIONS = {
  minVersion: MIN_TLS_VERSION,
  ecdhCurve: DOOR_KEY_EXCHANGE_GROUPS,
} as const;

/** TLS options for calls from this node to a friend's node. */
export const PEER_CLIENT_TLS_OPTIONS = {
  minVersion: MIN_TLS_VERSION,
  ecdhCurve: PEER_KEY_EXCHANGE_GROUPS,
} as const;
