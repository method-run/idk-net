// The egress door: the one way out for the apps you add on the Services page. It listens
// on the gateway's address on the apps network, port 443. An app looks up a friend's name,
// such as social.<friendhash>.idknet, and the apps DNS answers with this door. The door
// first checks who connects: only a registered app with egress "peers" gets past. Then it
// shows a certificate for the friend, signed by the personal CA, which the app trusts from
// its CA file. A friend you blocked gets a 403. Then the door checks the limits
// (call-limits.ts), the outbound relay signs the call and sends it to the friend, and the
// door logs one line for the call.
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
import { BUSY_RETRY_AFTER_S, egressCallLimits, releaseWhenDone, type CallLimits } from './call-limits.js';
import { notTrustedText, relayToFriend } from './outbound.js';
import { pathForLog } from './relay.js';

// The apps' compose files give each app this alias on the apps network (app-<name>), so
// its address tells the door which app is calling.
const APP_ALIAS_PREFIX = 'app-';

// Sign a friend's certificate again this long before it runs out.
const LEAF_RENEW_BEFORE_MS = 30 * 24 * 60 * 60 * 1000;

// How long the door keeps its list of app addresses. Short, so an app that you turn off
// stops calling out within seconds, but long enough that a burst of deliveries costs one
// database read and one lookup per app.
const CALLER_CACHE_MS = 5_000;

// An app must send a whole request in this time once it has a place. Without it, an app
// that sends its body slowly holds a place for the friend for as long as it likes: Fastify
// turns off Node's own timeout. The relay's own 30 s timeout starts after the body arrives.
const REQUEST_TIMEOUT_MS = 60_000;

// A connection with no bytes in either way for this time closes. An app that stops reading
// an answer would otherwise hold its place for as long as it likes. Longer than the request
// timeout and the relay's 30 s, so a call that works never meets it.
const CONNECTION_TIMEOUT_MS = 120_000;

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
  /** The calls each app and each friend may make. Default: egressCallLimits(). */
  limits?: CallLimits;
  /** Writes one line for each call. Default: the door's log, at info. Tests replace it. */
  logCall?: (call: EgressCall) => void;
  /** How long an app may take to send a whole request. Default: REQUEST_TIMEOUT_MS. */
  requestTimeoutMs?: number;
}

/** Why the door did not relay a call. */
export type EgressRefusal =
  'name' | 'path' | 'caller' | 'caller-check' | 'blocked' | 'not-friend' | 'status-check' | 'busy' | 'rate';

/** One call through the door, as the log shows it. */
export interface EgressCall {
  /** The app that called, or null when the door refused it before it knew. */
  app: string | null;
  /** The friend's hash, from the TLS name the app asked for. */
  friend: string | null;
  method: string;
  /** The path, with no query, cut to 256 characters: a query can hold data that the log must not keep. */
  path: string;
  /** The status the door sent, or null when the app hung up first. */
  status: number | null;
  /** Why the door did not relay the call. Absent for a relayed call. */
  refused?: EgressRefusal;
  /** True when the app hung up before the answer was sent. */
  aborted?: boolean;
  ms: number;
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
 * certificate for each friend by the name the app asks for, checks the caller, the name,
 * the friend's status, and the limits on each request, relays the call, and logs it. The
 * entry point listens on the gateway's apps address, port 443.
 *
 * @complexity O(1) per request with a warm cache; O(s) lookups every few seconds, where s is the number of apps that may call out
 */
export function buildEgressDoor(options: EgressDoorOptions): EgressDoor {
  const { ownHashDomain, identityService, trustStoreDb, servicesDb } = options;
  const lookupApp = options.lookupApp ?? _lookupAppAlias;
  const relay = options.relay ?? relayToFriend;
  const limits = options.limits ?? egressCallLimits();
  const requestTimeoutMs = options.requestTimeoutMs ?? REQUEST_TIMEOUT_MS;
  const logCall = options.logCall ?? ((entry: EgressCall) => app.log.info({ egress: entry }, 'egress door: call'));
  const appRange = new BlockList();
  appRange.addSubnet(options.appRange.address, options.appRange.prefix, 'ipv4');

  // One entry for each friend that an app called, or a signing in progress. An entry
  // goes when the friend is no longer in your friend list. A block keeps it, so an
  // unblock needs no new signing.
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
   * The TLS context for a name: a certificate for a node in your friend list, signed by
   * the current CA, with the overlap copy during the overlap. Null for any other name.
   *
   * @complexity O(1) with a warm cache; one signing per friend and CA
   */
  async function contextFor(servername: string): Promise<SecureContext | null> {
    const target = parseIdknetHost(servername);

    if (!target?.service || target.hashDomain === ownHashDomain) return null;

    const peer = await trustStoreDb.getPeerByHashDomain(target.hashDomain);

    // Every node in your friend list gets a certificate, also one you blocked or one that has
    // not added you yet: onRequest then answers 403. GoToSocial retries a dropped connection
    // for about 4 minutes, then marks the friend's host bad for an hour. A 403 is final: a
    // reply fails at once, nothing sent during a block arrives later, and the host is never
    // marked bad, so deliveries after an unblock are not dropped. A name that is not in the
    // list still gets none, so an app can not make the gateway sign for invented names, and
    // a removed friend's new connections fail, because the node no longer knows the name.
    if (!peer) {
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
    // One line for each call (logCall), plus warnings. Fastify's own request lines are off,
    // because they would log the query; the error handler below logs errors instead.
    logger: { level: 'info' },
    disableRequestLogging: true,
    connectionTimeout: CONNECTION_TIMEOUT_MS,
    https: {
      ...DOOR_TLS_OPTIONS,
      // A name that is not in your friend list gets no certificate, so the connection fails.
      SNICallback: (servername, done) => {
        contextFor(servername).then(
          (context) => (context ? done(null, context) : done(new Error('No certificate for this name'))),
          (err: Error) => done(err),
        );
      },
    },
  });

  // With request logging off, Fastify no longer logs a failed relay. Log the error with no
  // request, so the query stays out of the log.
  app.setErrorHandler((err, _request, reply) => {
    app.log.error({ err }, 'egress door: the relay failed');
    return reply.status(500).send({ error: 'The relay failed' });
  });

  app.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    const host = request.headers.host ?? '';
    const target = parseIdknetHost(host);
    const servername = (request.raw.socket as { servername?: string }).servername;
    const named = servername ? parseIdknetHost(servername) : null;
    const call: { app: string | null; refused?: EgressRefusal } = { app: null };

    // One line when the call ends, also when the app hangs up first.
    reply.raw.once('close', () => {
      const finished = reply.raw.writableFinished;

      try {
        logCall({
          app: call.app,
          friend: named?.hashDomain ?? null,
          method: request.method,
          path: pathForLog(request.url),
          status: finished ? reply.statusCode : null,
          ...(call.refused ? { refused: call.refused } : {}),
          ...(finished ? {} : { aborted: true }),
          ms: Math.round(reply.elapsedTime),
        });
      } catch (err) {
        // A throw in a 'close' listener would end the gateway.
        request.log.warn({ err }, 'egress door: could not log a call');
      }
    });

    // The certificate was picked for the TLS name. A call for another name on the same
    // connection would reach a friend the certificate does not name.
    if (!target?.service || target.hashDomain !== named?.hashDomain || target.service !== named.service) {
      call.refused = 'name';
      return reply.status(421).send({ error: 'The name does not match the connection' });
    }

    // Only a path: never a full URL or `*`, which could name another place.
    if (!request.url.startsWith('/')) {
      call.refused = 'path';
      return reply.status(400).send({ error: 'The request target must be a path' });
    }

    // Again on each request: an app you turn off stops within seconds, even on an open connection.
    try {
      call.app = await callerApp(request.ip);
    } catch (err) {
      call.refused = 'caller-check';
      request.log.warn({ err }, 'egress door: could not check the caller');
      return reply.status(503).send({ error: 'The door could not check the caller. Try again.' });
    }

    if (!call.app) {
      call.refused = 'caller';
      return reply.status(403).send({ error: 'Only an app with egress to friends may call out' });
    }

    // Again on each request: a friend you block or remove gets 403, also on an open
    // connection. A 403 does not count against the app's limits.
    let peer: Awaited<ReturnType<TrustStoreDb['getPeerByHashDomain']>>;

    try {
      peer = await trustStoreDb.getPeerByHashDomain(target.hashDomain);
    } catch (err) {
      call.refused = 'status-check';
      request.log.warn({ err }, "egress door: could not read the friend's status");
      reply.header('retry-after', String(BUSY_RETRY_AFTER_S));
      return reply.status(503).send({ error: "The door could not read the friend's status. Try again." });
    }

    if (peer?.status !== 'trusted') {
      call.refused = peer?.status === 'blocked' ? 'blocked' : 'not-friend';
      return reply.status(403).send({ error: notTrustedText(peer?.status ?? null) });
    }

    const refusal = startCallWithinLimits(call.app, target.hashDomain, request, reply);

    if (refusal) {
      call.refused = refusal;
      return reply;
    }

    return relay(request, reply, target, { trustStoreDb, identityService });
  });

  /**
   * Take a place for a call, or answer 503 or 429. The place is free again when the
   * answer is sent or the app hangs up, not when the relay returns: until then the door
   * holds the answer in memory. A refused call does not count against the app's minute.
   * A request that is not whole in time loses its connection, and so its place.
   *
   * @complexity O(1)
   */
  function startCallWithinLimits(
    caller: string,
    friend: string,
    request: FastifyRequest,
    reply: FastifyReply,
  ): EgressRefusal | null {
    const release = limits.tryStartCall(friend);

    if (!release) {
      reply.header('retry-after', String(BUSY_RETRY_AFTER_S));
      reply.status(503).send({ error: 'Too many calls to this friend run at once. Try again.' });
      return 'busy';
    }

    const waitMs = limits.waitBeforeCall(caller);

    if (waitMs > 0) {
      release();
      reply.header('retry-after', String(Math.ceil(waitMs / 1000)));
      reply.status(429).send({ error: 'This app sent too many calls to friends. Try again later.' });
      return 'rate';
    }

    const timer = setTimeout(() => {
      if (!request.raw.complete) request.raw.socket.destroy();
    }, requestTimeoutMs);
    releaseWhenDone(reply.raw, () => {
      clearTimeout(timer);
      release();
    });
    return null;
  }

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
