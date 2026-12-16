import type { IdentityService } from './service.js';

// Keep file names short; a long nickname is cut here.
const MAX_NICKNAME_CHARS = 32;

/**
 * The file name for a downloaded personal CA, such as "idk-net-56dccf74-my-node-ca.crt".
 * A phone's Downloads folder then tells apart CAs from different nodes. Used by the CA
 * download routes on the admin door and by the road screen's CA offer.
 *
 * @complexity O(n) in the nickname's length
 */
export function caFileName(
  identity: { hashDomain: string; nickname: string } | null,
  /** "new" for the CA prepared during a replacement, before the switch. */
  which: 'current' | 'new' = 'current',
): string {
  const suffix = which === 'new' ? 'ca-new.crt' : 'ca.crt';

  if (!identity) return `idk-net-${suffix}`;

  const nickname = identity.nickname
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_NICKNAME_CHARS)
    .replace(/^-+|-+$/g, '');
  const parts = ['idk-net', identity.hashDomain, nickname].filter(Boolean);
  return `${parts.join('-')}-${suffix}`;
}

/**
 * The node's .idknet name and nickname for caFileName, or null before the node has an identity.
 *
 * @complexity O(1) database reads
 */
export async function caFileIdentity(
  identityService: Pick<IdentityService, 'getIdentity'>,
): Promise<{ hashDomain: string; nickname: string } | null> {
  // A test double may have no getIdentity; a failed read only costs the plain name.
  const identity = await Promise.resolve(identityService.getIdentity?.()).catch(() => null);

  if (!identity) return null;

  return { hashDomain: identity.contactCard.hash_domain, nickname: identity.nickname };
}
