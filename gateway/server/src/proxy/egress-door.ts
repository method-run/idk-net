// The egress door: the one way out for the apps you add on the Services page. It listens
// on the gateway's address on the apps network, port 443. An app looks up a friend's name,
// such as social.<friendhash>.idknet, and the apps DNS answers with this door. The door
// first checks who connects: only a registered app with egress "peers" gets past. Then it
// shows a certificate for the friend, signed by the personal CA, which the app trusts from
// its CA file. Then the outbound relay signs the call and sends it to the friend.
// See "Slice 5" on docs/features/mastodon.md.

import { X509Certificate } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { BlockList, createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { createSecureContext, type SecureContext } from 'node:tls';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import type { ServicesDb } from '../db/services-db.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { FriendLeaf, IdentityService } from '../identity/service.js';
import { DOOR_TLS_OPTIONS } from '../tls/policy.js';
import { parseIdknetHost } from './idknet-host.js';
import { relayToFriend } from './outbound.js';

// The apps' compose files give each app this alias on the apps network (app-<name>), so
// its address tells the door which app is calling.
const APP_ALIAS_PREFIX = 'app-';

// Sign a friend's certificate again this long before it runs out.
const LEAF_RENEW_BEFORE_MS = 30 * 24 * 60 * 60 * 1000;

// How long the door keeps its list of app addresses. Short, so an app that you turn off
// stops calling out within seconds, but long enough that a burst of deliveries costs one
// database read and one lookup per app.
const CALLER_CACHE_MS = 5_000;

// Docker's answer when no running container has the name: the app is not running.
const NOT_FOUND_CODES = new Set(['ENOTFOUND', 'ENODATA']);

/** The door could not tell who is calling, for example because a lookup failed. */
class CallerCheckError extends Error {}

export interface EgressDoorOptions {
  ownHashDomain: string;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  servicesDb: Pick<ServicesDb, 'listEnabled'>;
  /** The addresses Docker gives apps, such as `10.10.100.128/25`. A caller outside it is never an app. */
  appRange: { address: string; prefix: number };
  /** The addresses of an app's container. Default: a DNS lookup of `app-<name>.`. Tests replace it. */
  lookupApp?: (name: string) => Promise<string[]>;
  /** Sends an accepted call to the friend. Default: relayToFriend. Tests replace it. */
  relay?: typeof relayToFriend;
}

export interface EgressDoor {
  /** Start listening. Returns the address, such as `https://10.10.100.10:443`. */
  listen(port: number, host: string): Promise<string>;
  close(): Promise<void>;
  /** The port it listens on. Tests listen on port 0. */
  port(): number;
}

/**
 * The addresses of an app's container on the apps network, by its alias. The trailing
 * dot keeps the resolver from adding search domains. No container: an empty list. Any
 * other failure throws, so the door does not mistake it for "not an app".
 *
 * @complexity O(1) plus one DNS lookup
 */
async function _lookupAppAlias(name: string): Promise<string[]> {
  try {
    return (await lookup(`${APP_ALIAS_PREFIX}${name}.`, { all: true, family: 4 })).map((a) => a.address);
  } catch (err) {
    if (NOT_FOUND_CODES.has((err as NodeJS.ErrnoException).code ?? '')) return [];

    throw new CallerCheckError(`Could not look up ${APP_ALIAS_PREFIX}${name}: ${(err as Error).message}`);
  }
}

/**
 * Whether a certificate must be signed again: the CA changed, or it runs out soon.
 *
 * @complexity O(1) plus one certificate parse
 */
function _leafIsStale(leaf: FriendLeaf, currentCaPem: string | null, now: number): boolean {
  if (leaf.caCertPem !== currentCaPem) return true;

  return Date.parse(new X509Certificate(leaf.certPem).validTo) - now < LEAF_RENEW_BEFORE_MS;
}

/**
 * An IPv4 address with any IPv6 wrapping taken off (`::ffff:10.10.100.130`).
 *
 * @complexity O(1)
 */
function _plainIpv4(address: string | undefined): string {
  return (address ?? '').replace(/^::ffff:/, '');
}

/**
 * Build the egress door. It checks the caller when a connection opens, picks a
 * certificate for each friend by the name the app asks for, checks the caller and the
 * name again on each request, and relays the call. The entry point listens on the
 * gateway's apps address, port 443.
 *
 * @complexity O(1) per request with a warm cache; O(s) lookups every few seconds, where s is the number of apps that may call out
 */
export function buildEgressDoor(options: EgressDoorOptions): EgressDoor {
  const { ownHashDomain, identityService, trustStoreDb, servicesDb } = options;
  const lookupApp = options.lookupApp ?? _lookupAppAlias;
  const relay = options.relay ?? relayToFriend;
  const appRange = new BlockList();
  appRange.addSubnet(options.appRange.address, options.appRange.prefix, 'ipv4');

  // One entry for each friend that an app called, or a signing in progress. An entry
  // goes when the friend is no longer trusted.
  const leaves = new Map<string, Promise<{ leaf: FriendLeaf; overlapPem: string | null; context: SecureContext }>>();
  let callers: { at: number; byAddress: Promise<Map<string, string>> } | null = null;

  /**
   * Each app's address, for the apps that are on and have egress "peers". An app counts
   * only when its alias gives exactly one address, inside the apps' range: two containers
   * with one alias, or an answer from outside, never count.
   *
   * @complexity O(s) lookups, where s is the number of apps that may call out
   */
  async function readCallers(): Promise<Map<string, string>> {
    const apps = (await servicesDb.listEnabled()).filter((s) => s.egress === 'peers');
    const byAddress = new Map<string, string>();

    for (const app of apps) {
      const addresses = await lookupApp(app.name);

      if (addresses.length === 1 && appRange.check(addresses[0], 'ipv4')) byAddress.set(addresses[0], app.name);
    }

    return byAddress;
  }

  /**
   * The app that calls from this address, or null. Throws CallerCheckError when the door
   * can not tell.
   *
   * @complexity O(1) with a warm cache
   */
  async function callerApp(address: string | undefined): Promise<string | null> {
    if (!callers || Date.now() - callers.at > CALLER_CACHE_MS) {
      callers = { at: Date.now(), byAddress: readCallers() };
      // A failed read is not kept: the next call tries again.
      callers.byAddress.catch(() => (callers = null));
    }

    return (await callers.byAddress).get(_plainIpv4(address)) ?? null;
  }

  /**
   * The TLS context for a name: a certificate for a trusted friend, signed by the
   * current CA, with the overlap copy during the overlap. Null for any other name.
   *
   * @complexity O(1) with a warm cache; one signing per friend and CA
   */
  async function contextFor(servername: string): Promise<SecureContext | null> {
    const target = parseIdknetHost(servername);

    if (!target?.service || target.hashDomain === ownHashDomain) return null;

    const peer = await trustStoreDb.getPeerByHashDomain(target.hashDomain);

    if (peer?.status !== 'trusted') {
      leaves.delete(target.hashDomain);
      return null;
    }

    // During the overlap after a CA switch, the door also sends the old CA's copy of the
    // new CA, so an app that still trusts only the old CA keeps working.
    const overlapPem = (await identityService.getCaOverlap())?.crossSignedPem ?? null;
    const currentCaPem = await identityService.getCustomCaCert();
    const cached = await leaves.get(target.hashDomain)?.catch(() => null);
    const fresh = cached && !_leafIsStale(cached.leaf, currentCaPem, Date.now()) ? cached : null;

    if (fresh && fresh.overlapPem === overlapPem) return fresh.context;

    const entry = (async () => {
      const leaf = fresh?.leaf ?? (await identityService.signFriendLeaf(target.hashDomain));

      if (!leaf) throw new Error('The node has no CA');

      const cert = overlapPem ? `${leaf.certPem.trimEnd()}\n${overlapPem}` : leaf.certPem;
      return { leaf, overlapPem, context: createSecureContext({ ...DOOR_TLS_OPTIONS, cert, key: leaf.keyPem }) };
    })();
    // Handshakes that arrive while this one signs wait for it, and do not sign again.
    leaves.set(target.hashDomain, entry);

    try {
      return (await entry).context;
    } catch {
      leaves.delete(target.hashDomain);
      return null;
    }
  }

  const app: FastifyInstance = Fastify({
    // Warnings only: a call that fails to reach a friend shows in the gateway's log.
    logger: { level: 'warn' },
    https: {
      ...DOOR_TLS_OPTIONS,
      // A name with no trusted friend gets no certificate, so the connection fails.
      SNICallback: (servername, done) => {
        contextFor(servername).then(
          (context) => (context ? done(null, context) : done(new Error('No certificate for this name'))),
          (err: Error) => done(err),
        );
      },
    },
  });

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host ?? '';
    const target = parseIdknetHost(host);
    const servername = (request.raw.socket as { servername?: string }).servername;
    const named = servername ? parseIdknetHost(servername) : null;

    // The certificate was picked for the TLS name. A call for another name on the same
    // connection would reach a friend the certificate does not name.
    if (!target?.service || target.hashDomain !== named?.hashDomain || target.service !== named.service) {
      return reply.status(421).send({ error: 'The name does not match the connection' });
    }

    // Only a path: never a full URL or `*`, which could name another place.
    if (!request.url.startsWith('/')) {
      return reply.status(400).send({ error: 'The request target must be a path' });
    }

    // Again on each request: an app you turn off stops within seconds, even on an open connection.
    try {
      if (!(await callerApp(request.ip))) {
        return reply.status(403).send({ error: 'Only an app with egress to friends may call out' });
      }
    } catch (err) {
      request.log.warn({ err }, 'egress door: could not check the caller');
      return reply.status(503).send({ error: 'The door could not check the caller. Try again.' });
    }

    return relay(request, reply, target, { trustStoreDb, identityService });
  });

  // The caller check runs when a connection opens, before TLS starts: a container that is
  // not an app never learns which names have a certificate, so it can not learn who your
  // friends are, and it costs the door no database read or signing.
  const gate: Server = createServer({ pauseOnConnect: true }, (socket: Socket) => {
    callerApp(socket.remoteAddress).then(
      (caller) => {
        if (!caller) {
          socket.destroy();
          return;
        }

        app.server.emit('connection', socket);
        socket.resume();
      },
      (err: Error) => {
        app.log.warn({ err }, 'egress door: could not check the caller');
        socket.destroy();
      },
    );
  });

  return {
    async listen(port, host) {
      await app.ready();
      await new Promise<void>((resolve, reject) => {
        gate.once('error', reject);
        gate.listen(port, host, () => {
          gate.off('error', reject);
          resolve();
        });
      });
      return `https://${host}:${(gate.address() as AddressInfo).port}`;
    },
    async close() {
      await new Promise<void>((resolve) => gate.close(() => resolve()));
      await app.close();
    },
    port() {
      return (gate.address() as AddressInfo).port;
    },
  };
}

export const _test = { leafIsStale: _leafIsStale, lookupAppAlias: _lookupAppAlias, plainIpv4: _plainIpv4 };
