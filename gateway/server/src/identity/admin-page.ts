// The admin page's address at the admin Duck DNS name, in the easy mode. The admin name
// points to the node's LAN address, so the admin page there opens only at home. The road
// screen on the public apps door links to it (D18 on Owner access).
import type { IdentityService } from './service.js';

const DUCKDNS_SUFFIX = '.duckdns.org';
const HTTPS_DEFAULT_PORT = 443;

/**
 * The admin page's origin at the admin Duck DNS name, with the port when it is not 443, or
 * null with no admin name.
 *
 * @complexity O(1)
 */
export function adminPageOrigin(
  /** The admin name without `.duckdns.org`, such as `alice-admin`. */
  adminHostname: string | null | undefined,
  /** The port on the computer that goes to the admin door (`IDK_APPS_HTTPS_PORT`). */
  port: number,
): string | null {
  if (!adminHostname) return null;

  const host = `${adminHostname.toLowerCase()}${DUCKDNS_SUFFIX}`;

  return port === HTTPS_DEFAULT_PORT ? `https://${host}` : `https://${host}:${port}`;
}

/**
 * A reader for the admin page's origin: from the admin name in the easy mode, or null in the
 * private mode or with no admin name. It reads the settings on each call, so a new admin name
 * works with no restart. Used by the entry point for the public apps door.
 *
 * @complexity O(1) per call, plus one settings read
 */
export function createAdminOriginReader(
  identityService: Pick<IdentityService, 'getEasyModeConfig'>,
  port: number,
): () => Promise<string | null> {
  return async () => adminPageOrigin((await identityService.getEasyModeConfig())?.adminHostname, port);
}
