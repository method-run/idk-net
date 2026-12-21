// Which of your services friends' nodes may reach. The inbound router asks here after a
// friend's node signatures pass.

import type { Service, ServicesDb } from '../db/services-db.js';

/** What the services table says about a name that a friend asks for. */
export type FriendServiceAnswer =
  /** The service is on and open to friends. */
  | { kind: 'open'; upstreamUrl: string }
  /** The service is off, but it is open to friends when it is on. */
  | { kind: 'off' }
  /** No service has this name, or it is not open to friends, such as a web client. */
  | { kind: 'none' };

/** Finds a service that a friend asks for, by its name. Reads the services table on each call. */
export type FriendServiceLookup = (name: string) => Promise<FriendServiceAnswer>;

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
  return async (name) => {
    const service = await servicesDb.getByName(name);

    if (!service) return { kind: 'none' };

    if (isOpenToFriends(service)) return { kind: 'open', upstreamUrl: service.upstreamUrl };

    return isOpenToFriends({ ...service, enabled: true }) ? { kind: 'off' } : { kind: 'none' };
  };
}
