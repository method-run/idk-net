// The paths of a hosted app that a friend's node must never reach.

/**
 * First path segments that belong to you, not to federation: sign-in (`/auth/sign_in`),
 * OAuth (`/oauth/authorize`, `/oauth/token`), the client API (`/api/v1/…`), the settings
 * and admin pages, and GoToSocial's Prometheus `/metrics`. GoToSocial and Mastodon use
 * these names. Federation (WebFinger, nodeinfo, actors, inboxes, outboxes, media) uses
 * none of them, and neither does the guestbook.
 */
// A short refuse list breaks less than a full allow list. One list serves every service;
// a list for each service in the service registry can replace it.
export const DEFAULT_FRIEND_REFUSED_SEGMENTS: ReadonlySet<string> = new Set([
  'auth',
  'oauth',
  'api',
  'settings',
  'admin',
  'metrics',
]);

/**
 * Tell if a request target is on a path that a friend's node must never reach. The check
 * reads the path the way an app's router does: percent-decoded, without empty or `.`
 * segments, with `..` applied, `\` read as `/`, and in lower case. So `/%61pi/v1`,
 * `//api`, `/x/../api`, and `/API` are all refused. A path that does not decode is refused.
 * Used by the inbound router after it checks the friend's signatures.
 *
 * @complexity O(n) where n is the length of the request target
 */
export function isRefusedForFriends(
  /** The request target as sent: path and query. */
  url: string,
  /** First path segments to refuse, in lower case. */
  refusedSegments: ReadonlySet<string>,
): boolean {
  const path = url.split('?')[0];
  let decoded: string;

  try {
    decoded = decodeURIComponent(path);
  } catch {
    return true;
  }

  const segments: string[] = [];

  for (const segment of decoded.replace(/\\/g, '/').split('/')) {
    if (segment === '' || segment === '.') continue;

    if (segment === '..') {
      segments.pop();
      continue;
    }

    segments.push(segment.toLowerCase());
  }

  return segments.length > 0 && refusedSegments.has(segments[0]);
}
