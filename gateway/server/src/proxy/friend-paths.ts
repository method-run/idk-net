// The paths of a hosted app that a friend's node must never reach. Each service keeps its
// own list in the services table (services/friend-access.ts gives the defaults).

/**
 * Tell if a request target is on a path that a friend's node must never reach. The check
 * reads the path the way an app's router does: percent-decoded, without empty or `.`
 * segments, with `..` applied, `\` read as `/`, and in lower case. So `/%61pi/v1`,
 * `//api`, `/x/../api`, and `/API` are all refused. A path that does not decode is refused.
 * Used by the inbound router after it checks the friend's signatures.
 *
 * @complexity O(n + k) where n is the length of the request target and k is the list length
 */
export function isRefusedForFriends(
  /** The request target as sent: path and query. */
  url: string,
  /** The service's list: first path segments to refuse, normalized (normalizeFriendRefusedPaths). */
  refusedPaths: readonly string[],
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

  return segments.length > 0 && refusedPaths.includes(segments[0]);
}
