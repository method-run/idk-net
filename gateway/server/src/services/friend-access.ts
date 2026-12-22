// Which of your services friends' nodes may reach, and which paths of each they can not
// reach. The inbound router asks here after a friend's node signatures pass.

import { normalizeFriendRefusedPaths, type Service, type ServicesDb } from '../db/services-db.js';

/**
 * First path segments of a GoToSocial app that belong to you, not to federation: sign-in
 * (`/auth/sign_in`), OAuth (`/oauth/authorize`, `/oauth/token`), the client API
 * (`/api/v1/…`), the settings and admin pages, and the Prometheus `/metrics`. Mastodon uses
 * the same names. Federation (WebFinger, nodeinfo, actors, inboxes, outboxes, media) uses
 * none of them.
 */
// A short refuse list breaks less than a full allow list.
export const GOTOSOCIAL_FRIEND_REFUSED_PATHS: readonly string[] = Object.freeze([
  'auth',
  'oauth',
  'api',
  'settings',
  'admin',
  'metrics',
]);

// The messenger's own pages: your conversations and your node's name. Friends deliver only
// to /inbox. The messenger refuses friends on these pages itself; this list is a second
// guard at the gateway.
export const MESSENGER_FRIEND_REFUSED_PATHS: readonly string[] = Object.freeze([
  ...GOTOSOCIAL_FRIEND_REFUSED_PATHS,
  'conversations',
  'node',
]);

// The paths that friends can not reach, by the app that a setup page added (the `app`
// column). Keep the key in step with GOTOSOCIAL_APP in apps/gotosocial.ts.
const FRIEND_REFUSED_PATHS_BY_APP: Readonly<Record<string, readonly string[]>> = {
  gotosocial: GOTOSOCIAL_FRIEND_REFUSED_PATHS,
};

/** Where to warn about a stored list that is not a list of paths. A Fastify logger fits. */
export interface FriendAccessLog {
  warn(details: object, message: string): void;
}

/**
 * The paths that friends can not reach on a service with no list of its own, by its kind:
 * the GoToSocial list for a GoToSocial app, and the same list for any other service,
 * because an app that the node does not know may have sign-in or admin pages at those names.
 *
 * @complexity O(1)
 */
export function defaultFriendRefusedPaths(service: Pick<Service, 'app'>): string[] {
  const byApp = service.app && Object.hasOwn(FRIEND_REFUSED_PATHS_BY_APP, service.app);

  return [...(byApp ? FRIEND_REFUSED_PATHS_BY_APP[service.app!] : GOTOSOCIAL_FRIEND_REFUSED_PATHS)];
}

/**
 * The paths that friends can not reach on a service: its own list, or the default for its
 * kind when it has none (null). A stored value that is not a list of paths also gets the
 * default, and a warning. Used by the friends' door and by the Services page.
 *
 * @complexity O(k) where k is the length of the list
 */
export function friendRefusedPathsFor(
  service: Pick<Service, 'name' | 'app' | 'friendRefusedPaths'>,
  /** Optional: without it, a bad stored value gets the default with no warning. */
  log?: FriendAccessLog,
): string[] {
  const stored: unknown = service.friendRefusedPaths;

  if (stored === null || stored === undefined) return defaultFriendRefusedPaths(service);

  if (Array.isArray(stored) && stored.every((entry) => typeof entry === 'string')) {
    return normalizeFriendRefusedPaths(stored);
  }

  log?.warn(
    { service: service.name },
    'services: the refuse list for friends is not a list of paths; using the default',
  );
  return defaultFriendRefusedPaths(service);
}

/** A service that is on and open to friends. */
export interface OpenFriendService {
  kind: 'open';
  upstreamUrl: string;
  /** The first path segments that friends can not reach, normalized. */
  refusedPaths: readonly string[];
}

/** What the services table says about a name that a friend asks for. */
export type FriendServiceAnswer =
  | OpenFriendService
  /** The service is off, but it is open to friends when it is on. */
  | { kind: 'off' }
  /** No service has this name, or it is not open to friends, such as a web client. */
  | { kind: 'none' };

/** Finds a service that a friend asks for, by its name. Reads the services table on each call. */
export type FriendServiceLookup = (name: string, log?: FriendAccessLog) => Promise<FriendServiceAnswer>;

/**
 * Whether friends' nodes may reach a service. Friends reach a service that is on, and that
 * is on a path (such as the guestbook) or has its own name and talks to friends (`host`
 * with egress `peers`, such as GoToSocial): friends must reach it to follow you and send
 * you posts. Every other service is closed to friends: a web client, such as Phanpy, a
 * `dedicated-port` service, and any kind added later.
 *
 * @complexity O(1)
 */
export function isOpenToFriends(service: Pick<Service, 'enabled' | 'exposure' | 'egress'>): boolean {
  return (
    service.enabled && (service.exposure === 'path' || (service.exposure === 'host' && service.egress === 'peers'))
  );
}

/**
 * Build the lookup that the inbound router uses to find a service for a friend. It reads
 * the services table on each call, so an app you add or turn off counts at once. Used by
 * app.ts for the friends' door. A failed table read rejects.
 *
 * @complexity O(1) plus one table read per call
 */
export function friendServiceLookup(servicesDb: Pick<ServicesDb, 'getByName'>): FriendServiceLookup {
  return async (name, log) => {
    const service = await servicesDb.getByName(name);

    if (!service) return { kind: 'none' };

    if (isOpenToFriends(service)) {
      return { kind: 'open', upstreamUrl: service.upstreamUrl, refusedPaths: friendRefusedPathsFor(service, log) };
    }

    return isOpenToFriends({ ...service, enabled: true }) ? { kind: 'off' } : { kind: 'none' };
  };
}
