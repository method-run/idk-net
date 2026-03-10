import { computeHashDomain } from './hash-domain.js';

export interface ContactCard {
  version: 2;
  nickname: string;
  public_key: string;
  hash_domain: string;
  endpoints: string[];
}

// Bump when the card schema changes in a breaking way.
const SUPPORTED_VERSIONS = [2];

// 8 lowercase hex chars (e.g., "3f8a1c2b")
const HASH_DOMAIN_PATTERN = /^[0-9a-f]{8}$/;

/**
 * Create a contact card from the node's identity for sharing with peers.
 * Contact cards are the primary mechanism for peer discovery and trust establishment.
 * Used by the identity API route to build the shareable card.
 *
 * @complexity O(1)
 */
export function createContactCard(identity: { nickname: string; publicKey: string; endpoints?: string[] }): ContactCard {
  return {
    version: 2,
    nickname: identity.nickname,
    public_key: identity.publicKey,
    hash_domain: computeHashDomain(identity.publicKey),
    endpoints: identity.endpoints ?? [],
  };
}

/**
 * Validate a contact card structure before trusting its contents.
 * Collects all errors rather than failing fast — better UX for debugging.
 * Used when receiving contact cards from peers via the add-peer API.
 *
 * @complexity O(1)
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

      try {
        const url = new URL(ep);

        if (url.protocol !== 'http:' && url.protocol !== 'https:') {
          errors.push(`Invalid endpoint scheme: ${url.protocol} (must be http or https)`);
        }

        const hostname = url.hostname;

        // Reject internal/private hostnames to prevent SSRF
        if (
          hostname === 'localhost' ||
          hostname.endsWith('.local') ||
          hostname.endsWith('.internal') ||
          /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|127\.|169\.254\.|0\.)/.test(hostname)
        ) {
          errors.push(`Endpoint uses a private/internal address: ${hostname}`);
        }
      } catch {
        errors.push(`Invalid endpoint URL: ${ep}`);
      }
    }
  }

  return errors;
}
