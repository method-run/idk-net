import { computeHashDomain } from './hash-domain.js';
import { isPrivateOrReservedIp } from '../net/ip-classify.js';

export interface ContactCard {
  version: 2 | 3;
  nickname: string;
  public_key: string;
  hash_domain: string;
  endpoints: string[];
  // v3 only — SHA-256 fingerprint of the peer's served TLS leaf in lowercase hex (legacy
  // leaf-pinning; breaks on cert rotation, so tls_ca is preferred when present).
  tls_fingerprint?: string;
  // Additive (any version): the peer's personal CA certificate (PEM). When present, peers
  // pin THIS (rotation-proof — the CA is stable ~10y) instead of the leaf fingerprint.
  // Un-upgraded nodes ignore the field and fall back to tls_fingerprint, so it needs no
  // version bump — mixed networks still peer, degrading to leaf-pinning.
  tls_ca?: string;
}

// Bump when the card schema changes in a BREAKING way. tls_ca is additive (not breaking).
const SUPPORTED_VERSIONS = [2, 3];

/**
 * Return the primary (reachable) endpoint for a peer or contact card, or undefined.
 * Today the schema permits multiple endpoints but every consumer picks endpoints[0].
 * Going through this helper makes that convention explicit and gives us a single
 * place to evolve the selection rule (e.g., prefer https over http, try fallbacks).
 *
 * @complexity O(1)
 */
export function primaryEndpoint(card: { endpoints: string[] }): string | undefined {
  return card.endpoints[0];
}

// 8 lowercase hex chars (e.g., "3f8a1c2b")
const HASH_DOMAIN_PATTERN = /^[0-9a-f]{8}$/;

// 64 lowercase hex chars — SHA-256 cert fingerprint.
const FINGERPRINT_PATTERN = /^[0-9a-f]{64}$/;

/**
 * Create a contact card from the node's identity for sharing with peers.
 * Emits v3 when a TLS fingerprint is provided so peers can pin our cert; v2 otherwise.
 * Used by the identity API route to build the shareable card.
 *
 * @complexity O(1)
 */
export function createContactCard(identity: {
  nickname: string;
  publicKey: string;
  endpoints?: string[];
  tlsFingerprint?: string;
  /** The node's personal CA cert (PEM). Emitted as tls_ca so peers pin the CA, not the leaf. */
  caCertPem?: string;
}): ContactCard {
  const base = {
    nickname: identity.nickname,
    public_key: identity.publicKey,
    hash_domain: computeHashDomain(identity.publicKey),
    endpoints: identity.endpoints ?? [],
    // Additive — carry the CA when we have one, regardless of card version.
    ...(identity.caCertPem ? { tls_ca: identity.caCertPem } : {}),
  };

  if (identity.tlsFingerprint) {
    return {
      version: 3,
      ...base,
      tls_fingerprint: identity.tlsFingerprint,
    };
  }

  return { version: 2, ...base };
}

/**
 * Validate a contact card structure before trusting its contents.
 * Collects all errors rather than failing fast — better UX for debugging.
 * Used when receiving contact cards from peers via the add-peer API.
 *
 * @complexity O(n) in number of endpoints
 */
export function validateContactCard(card: unknown): string[] {
  const errors: string[] = [];

  if (!card || typeof card !== 'object') {
    errors.push('Contact card must be an object');
    return errors;
  }

  const c = card as Record<string, unknown>;

  if (typeof c.version !== 'number') {
    errors.push('Missing or invalid version');
  } else if (!SUPPORTED_VERSIONS.includes(c.version)) {
    errors.push(`Unsupported version: ${c.version}`);
  }

  if (!c.nickname || typeof c.nickname !== 'string') {
    errors.push('Missing nickname');
  }

  if (!c.public_key || typeof c.public_key !== 'string') {
    errors.push('Missing public_key');
  } else if (!c.public_key.startsWith('ed25519:')) {
    errors.push('Invalid public_key format');
  }

  if (!c.hash_domain || typeof c.hash_domain !== 'string') {
    errors.push('Missing hash_domain');
  } else if (!HASH_DOMAIN_PATTERN.test(c.hash_domain)) {
    errors.push('Invalid hash_domain format: must be 8 lowercase hex chars');
  }

  // hash_domain must actually derive from public_key. Without this, a hostile
  // card can carry a well-formed hash_domain that shadows an existing trusted
  // peer's (a confused-deputy / trust-store shadowing attack), since outbound
  // routing and lookups key on hash_domain. Only checkable when both fields are
  // individually well-formed.
  if (
    typeof c.public_key === 'string' &&
    c.public_key.startsWith('ed25519:') &&
    typeof c.hash_domain === 'string' &&
    HASH_DOMAIN_PATTERN.test(c.hash_domain)
  ) {
    let derived: string | null = null;

    try {
      derived = computeHashDomain(c.public_key);
    } catch {
      // public_key isn't a parseable key; the format checks above already recorded
      // what they could — skip the derivation comparison rather than double-report.
    }

    if (derived !== null && derived !== c.hash_domain) {
      errors.push('hash_domain does not match public_key');
    }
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

      // Reject control characters (incl. CR, LF, NUL) before URL parsing.
      // The WHATWG URL parser silently strips them, which would let a hostile peer
      // smuggle log-injection payloads through validation and into our log lines.
      if (/[\x00-\x1f\x7f]/.test(ep)) {
        errors.push('Endpoint contains control characters');
        continue;
      }

      try {
        const url = new URL(ep);

        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          errors.push(`Invalid endpoint scheme: ${url.protocol} (must be http or https)`);
        }

        const hostname = url.hostname;

        // Reject internal/private hosts to prevent SSRF — a peer's advertised
        // endpoint must be publicly routable. isPrivateOrReservedIp covers IPv4,
        // IPv6, IPv4-mapped IPv6, and CGNAT (bracketed IPv6 literals bypassed the
        // old IPv4-only regex, and CGNAT 100.64/10 wasn't covered at all).
        if (
          hostname === 'localhost' ||
          hostname.endsWith('.local') ||
          hostname.endsWith('.internal') ||
          isPrivateOrReservedIp(hostname)
        ) {
          errors.push(`Endpoint uses a private/internal address: ${hostname}`);
        }
      } catch {
        errors.push(`Invalid endpoint URL: ${ep}`);
      }
    }
  }

  // v3 requires a properly-formatted TLS fingerprint. v2 ignores the field entirely.
  if (c.version === 3) {
    if (typeof c.tls_fingerprint !== 'string') {
      errors.push('Missing tls_fingerprint (required for v3)');
    } else if (!FINGERPRINT_PATTERN.test(c.tls_fingerprint)) {
      errors.push('Invalid tls_fingerprint format: must be 64 lowercase hex chars');
    }
  }

  // tls_ca is optional (additive) — but if present it must be a PEM certificate, so a
  // malformed value is caught here rather than at TLS-pin time.
  if ('tls_ca' in c && c.tls_ca !== undefined) {
    if (typeof c.tls_ca !== 'string' || !c.tls_ca.includes('-----BEGIN CERTIFICATE-----')) {
      errors.push('Invalid tls_ca: must be a PEM certificate');
    }
  }

  return errors;
}
