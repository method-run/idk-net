import type { Identity } from './identity';

/**
 * Error thrown when parsing an invalid contact card.
 */
export class ContactCardParseError extends Error {
  constructor(
    message: string,
    public readonly errors: string[]
  ) {
    super(message);
    this.name = 'ContactCardParseError';
  }
}

export interface ContactCard {
  version: 1;
  nickname: string;
  public_key: string;
  endpoints: string[];
  email?: string;
  tls_fingerprint?: string;
  share_id?: string;
}

export interface ContactCardOptions {
  email?: string;
  tlsFingerprint?: string;
  shareId?: string;
}

/**
 * Generate a shareable contact card containing this node's public identity.
 * Contact cards are the primary mechanism for peer discovery and trust establishment.
 * @complexity O(endpoints.length) - shallow copy of endpoints array
 */
export function generateContactCard(
  identity: Pick<Identity, 'nickname' | 'publicKey'>,
  endpoints: string[],
  options?: ContactCardOptions
): ContactCard {
  const card: ContactCard = {
    version: 1,
    nickname: identity.nickname,
    public_key: identity.publicKey,
    endpoints: [...endpoints],
  };

  if (options?.email) {
    card.email = options.email;
  }
  if (options?.tlsFingerprint) {
    card.tls_fingerprint = options.tlsFingerprint;
  }
  if (options?.shareId) {
    card.share_id = options.shareId;
  }

  return card;
}

/**
 * Serialize contact card to compact JSON for QR codes and sharing.
 * Omits undefined optional fields to minimize payload size.
 * @complexity O(1) - fixed number of fields
 */
export function serializeContactCard(card: ContactCard): string {
  const output: Record<string, unknown> = {
    version: card.version,
    nickname: card.nickname,
    public_key: card.public_key,
    endpoints: card.endpoints,
  };

  if (card.email !== undefined) {
    output.email = card.email;
  }
  if (card.tls_fingerprint !== undefined) {
    output.tls_fingerprint = card.tls_fingerprint;
  }
  if (card.share_id !== undefined) {
    output.share_id = card.share_id;
  }

  return JSON.stringify(output);
}

const SUPPORTED_VERSIONS = [1];

/**
 * Validate a contact card structure before trusting its contents.
 * Collects all errors rather than failing fast - better UX for debugging.
 * @complexity O(1) - fixed number of field checks
 */
export function validateContactCard(card: unknown): string[] {
  const errors: string[] = [];

  if (!card || typeof card !== 'object') {
    errors.push('Contact card must be an object');
    return errors;
  }

  const c = card as Record<string, unknown>;

  // Version
  if (typeof c.version !== 'number') {
    errors.push('Missing or invalid version');
  } else if (!SUPPORTED_VERSIONS.includes(c.version)) {
    errors.push(`Unsupported version: ${c.version}`);
  }

  // Nickname
  if (!c.nickname || typeof c.nickname !== 'string') {
    errors.push('Missing nickname');
  }

  // Public key
  if (!c.public_key || typeof c.public_key !== 'string') {
    errors.push('Missing public_key');
  } else if (!c.public_key.startsWith('ed25519:')) {
    errors.push('Invalid public_key format');
  }

  // Endpoints
  if (!('endpoints' in c)) {
    errors.push('Missing endpoints');
  } else if (!Array.isArray(c.endpoints)) {
    errors.push('endpoints must be an array');
  }

  return errors;
}

/**
 * Parsed contact card - same as ContactCard but guaranteed valid.
 */
export type ParsedContactCard = ContactCard;

/**
 * Parse and validate a contact card from untrusted JSON input.
 * Used when receiving contact cards from peers - never trust without validation.
 * @complexity O(validateContactCard)
 */
export function parseContactCard(json: string): ParsedContactCard {
  let parsed: unknown;

  try {
    parsed = JSON.parse(json);
  } catch {
    throw new ContactCardParseError('Invalid JSON', ['Failed to parse JSON']);
  }

  const errors = validateContactCard(parsed);

  if (errors.length > 0) {
    throw new ContactCardParseError(
      `Invalid contact card: ${errors[0]}`,
      errors
    );
  }

  return parsed as ParsedContactCard;
}
