import * as ed from '@noble/ed25519';
import { X509Certificate } from 'node:crypto';
import { computeHashDomain } from './hash-domain.js';
import { computeNodeCode, isNodeCode, mldsaSign, mldsaVerify, parseMldsaPublicKey } from './node-code.js';
import { parsePublicKey } from './keys.js';
import { isPrivateOrReservedIp } from '../net/ip-classify.js';

/**
 * A contact card, version 4: what a friend's node needs to reach and trust yours.
 * Friends' nodes get it over the network, in a signed card (`SignedCard`), and check it
 * against the node code that their owner scanned. Versions 2 and 3 are gone: the owner
 * swaps node codes again with each friend.
 */
export interface ContactCard {
  version: 4;
  nickname: string;
  /** The Ed25519 key (`ed25519:`). */
  public_key: string;
  /** The ML-DSA-87 key (`mldsa87:`). */
  mldsa_public_key: string;
  /** The `.idknet` name: the first 8 hex characters of SHA-256 over the Ed25519 key. */
  hash_domain: string;
  endpoints: string[];
  /** The personal CA (P-384, PEM). Browsers on your devices trust it; friends' nodes do not use it. */
  tls_ca: string;
  /** The node CA (ML-DSA-87, PEM). Friends' nodes pin it for calls to your door. */
  node_ca: string;
}

/**
 * A card as it travels between nodes: the exact JSON text that the node signed, and the
 * two signatures over it. `payload` is the card plus `issued_at`, so a card update can
 * not be replaced by an older card.
 */
export interface SignedCard {
  version: 4;
  payload: string;
  sig_ed25519: string;
  sig_mldsa87: string;
}

const CARD_VERSION = 4;
// Separates card signatures from request signatures made with the same keys.
const CARD_SIGNATURE_LABEL = 'idk-net card v4\n';
const ED25519_SEED_SIZE = 32;
// A card is about 21 KB; refuse anything far larger before parsing it.
const MAX_SIGNED_CARD_CHARS = 64 * 1024;

/**
 * Return the primary (reachable) endpoint for a peer or contact card, or undefined.
 * Every consumer picks endpoints[0]; this helper is the one place to change that rule.
 *
 * @complexity O(1)
 */
export function primaryEndpoint(card: { endpoints: string[] }): string | undefined {
  return card.endpoints[0];
}

// 8 lowercase hex chars (e.g., "3f8a1c2b")
const HASH_DOMAIN_PATTERN = /^[0-9a-f]{8}$/;

/**
 * Make this node's contact card from its identity.
 * Used by the identity service; the node signs it with `signCard` before it sends it.
 *
 * @complexity O(1)
 */
export function createContactCard(identity: {
  nickname: string;
  publicKey: string;
  mldsaPublicKey: string;
  endpoints?: string[];
  caCertPem: string;
  nodeCaCertPem: string;
}): ContactCard {
  return {
    version: CARD_VERSION,
    nickname: identity.nickname,
    public_key: identity.publicKey,
    mldsa_public_key: identity.mldsaPublicKey,
    hash_domain: computeHashDomain(identity.publicKey),
    endpoints: identity.endpoints ?? [],
    tls_ca: identity.caCertPem,
    node_ca: identity.nodeCaCertPem,
  };
}

/**
 * Sign a card with both node keys. Used when a node sends its card to a friend's node:
 * the card fetch, the invite, and a card update.
 *
 * @complexity O(n) in the card size, plus one Ed25519 and one ML-DSA-87 signature
 */
export async function signCard(
  card: ContactCard,
  keys: { ed25519PrivateKey: Uint8Array; mldsaPrivateKeyDer: Uint8Array },
  issuedAt: Date = new Date(),
): Promise<SignedCard> {
  const payload = JSON.stringify({ ...card, issued_at: issuedAt.toISOString() });
  const message = cardMessage(payload);
  const edSignature = await ed.signAsync(message, keys.ed25519PrivateKey.slice(0, ED25519_SEED_SIZE));

  return {
    version: CARD_VERSION,
    payload,
    sig_ed25519: Buffer.from(edSignature).toString('base64'),
    sig_mldsa87: mldsaSign(message, keys.mldsaPrivateKeyDer).toString('base64'),
  };
}

export type OpenedCard =
  { ok: true; card: ContactCard; issuedAt: Date; nodeCode: string } | { ok: false; error: string; details?: string[] };

/**
 * Check a signed card and read it: the fields, both signatures, and, when given, the node
 * code that the owner scanned. Used by every route that takes a friend's card.
 *
 * @complexity O(n) in the card size, plus one Ed25519 and one ML-DSA-87 verification
 */
export async function openSignedCard(
  signed: unknown,
  /** The node code that the owner scanned or pasted. Left out: the card only has to be self-consistent. */
  expectedNodeCode?: string,
): Promise<OpenedCard> {
  if (!signed || typeof signed !== 'object') return { ok: false, error: 'The card must be an object' };

  const s = signed as Record<string, unknown>;

  if (s.version !== CARD_VERSION) return { ok: false, error: `Unsupported card version: ${String(s.version)}` };

  if (typeof s.payload !== 'string' || typeof s.sig_ed25519 !== 'string' || typeof s.sig_mldsa87 !== 'string') {
    return { ok: false, error: 'The card needs payload, sig_ed25519, and sig_mldsa87' };
  }

  if (s.payload.length > MAX_SIGNED_CARD_CHARS) return { ok: false, error: 'The card is too large' };

  let parsed: Record<string, unknown>;

  try {
    parsed = JSON.parse(s.payload) as Record<string, unknown>;
  } catch {
    return { ok: false, error: 'The card payload is not JSON' };
  }

  const { issued_at: issuedAtText, ...fields } = parsed;
  const issuedAt = typeof issuedAtText === 'string' ? new Date(issuedAtText) : new Date(NaN);
  const errors = validateContactCard(fields);

  if (Number.isNaN(issuedAt.getTime())) errors.push('Missing or invalid issued_at');
  if (errors.length > 0) return { ok: false, error: 'Invalid contact card', details: errors };

  const card = fields as unknown as ContactCard;
  const nodeCode = computeNodeCode(card.public_key, card.mldsa_public_key);

  if (expectedNodeCode !== undefined && nodeCode !== expectedNodeCode) {
    return { ok: false, error: 'The card does not match the node code' };
  }

  const message = cardMessage(s.payload);
  const edOk = await ed
    .verifyAsync(Buffer.from(s.sig_ed25519, 'base64'), message, parsePublicKey(card.public_key))
    .catch(() => false);

  if (!edOk || !mldsaVerify(message, Buffer.from(s.sig_mldsa87, 'base64'), card.mldsa_public_key)) {
    return { ok: false, error: 'The card signatures are not valid' };
  }

  return { ok: true, card, issuedAt, nodeCode };
}

function cardMessage(payload: string): Uint8Array {
  return new TextEncoder().encode(`${CARD_SIGNATURE_LABEL}${payload}`);
}

/**
 * Check the fields of a card's content. Collects all errors, for better debugging.
 * Used by openSignedCard; the signatures and the node code are checked there.
 *
 * @complexity O(n) in the number of endpoints
 */
export function validateContactCard(card: unknown): string[] {
  const errors: string[] = [];

  if (!card || typeof card !== 'object') {
    errors.push('Contact card must be an object');
    return errors;
  }

  const c = card as Record<string, unknown>;

  if (c.version !== CARD_VERSION) errors.push(`Unsupported version: ${String(c.version)}`);

  if (!c.nickname || typeof c.nickname !== 'string') {
    errors.push('Missing nickname');
  }

  let edKeyOk = false;

  if (typeof c.public_key !== 'string') {
    errors.push('Missing public_key');
  } else {
    try {
      parsePublicKey(c.public_key);
      edKeyOk = true;
    } catch {
      errors.push('Invalid public_key');
    }
  }

  if (typeof c.mldsa_public_key !== 'string') {
    errors.push('Missing mldsa_public_key');
  } else {
    try {
      parseMldsaPublicKey(c.mldsa_public_key);
    } catch {
      errors.push('Invalid mldsa_public_key');
    }
  }

  // hash_domain must derive from public_key, so a card can not shadow another friend's
  // `.idknet` name (outbound routing and lookups key on it).
  if (typeof c.hash_domain !== 'string' || !HASH_DOMAIN_PATTERN.test(c.hash_domain)) {
    errors.push('Invalid hash_domain format: must be 8 lowercase hex chars');
  } else if (edKeyOk && computeHashDomain(c.public_key as string) !== c.hash_domain) {
    errors.push('hash_domain does not match public_key');
  }

  if (!('endpoints' in c)) {
    errors.push('Missing endpoints');
  } else if (!Array.isArray(c.endpoints)) {
    errors.push('endpoints must be an array');
  } else {
    for (const ep of c.endpoints) {
      if (typeof ep !== 'string') {
        errors.push('Each endpoint must be a string');
        break;
      }

      const error = endpointError(ep);

      if (error) errors.push(error);
    }
  }

  if (typeof c.tls_ca !== 'string' || !c.tls_ca.includes('-----BEGIN CERTIFICATE-----')) {
    errors.push('Invalid tls_ca: must be a PEM certificate');
  }

  if (typeof c.node_ca !== 'string' || !isMldsaCaCert(c.node_ca)) {
    errors.push('Invalid node_ca: must be an ML-DSA-87 CA certificate (PEM)');
  }

  return errors;
}

/**
 * Check one address that this node will call: a public http(s) URL, with no control
 * characters. Null when it is fine. Used for card endpoints and for the address in a
 * scanned code, which the node calls before it has the card.
 *
 * @complexity O(n) in the address length
 */
export function endpointError(ep: string): string | null {
  // Reject control characters (incl. CR, LF, NUL) before URL parsing. The WHATWG URL
  // parser silently strips them, which would let a hostile peer smuggle log-injection
  // payloads through validation and into our log lines.
  if (/[\x00-\x1f\x7f]/.test(ep)) return 'Endpoint contains control characters';

  let url: URL;

  try {
    url = new URL(ep);
  } catch {
    return `Invalid endpoint URL: ${ep}`;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return `Invalid endpoint scheme: ${url.protocol} (must be http or https)`;
  }

  const hostname = url.hostname;

  // Reject internal/private hosts to prevent SSRF — an address this node calls must be
  // publicly routable. isPrivateOrReservedIp covers IPv4, IPv6, IPv4-mapped IPv6, and CGNAT.
  if (
    hostname === 'localhost' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    isPrivateOrReservedIp(hostname)
  ) {
    return `Endpoint uses a private/internal address: ${hostname}`;
  }

  return null;
}

function isMldsaCaCert(pem: string): boolean {
  try {
    const cert = new X509Certificate(pem);
    return cert.ca && cert.publicKey.asymmetricKeyType === 'ml-dsa-87';
  } catch {
    return false;
  }
}

export { isNodeCode };
