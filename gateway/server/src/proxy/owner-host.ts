// Owner routing on the admin door: `<service>.<own hash>.idknet`, and the public name
// stored with the app (such as `<service>.<duck>.duckdns.org`), go to that service,
// streamed, with websockets. For apps that own the root path, such as GoToSocial. The
// forwarding (registerAppRouting) is apart from the decision, so another door can reuse it.
import http from 'node:http';
import https from 'node:https';
import type { Socket } from 'node:net';
import type { Duplex } from 'node:stream';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { SESSION_COOKIE } from '../constants.js';
import type { Service, ServicesDb } from '../db/services-db.js';
import { publicNameCandidate, resolveOwnerServiceTarget } from './idknet-host.js';
import { PEER_HEADER_PREFIX, withoutHopByHop } from './relay.js';

// The headers the owner route owns, so a caller's copy never reaches the app: the
// forwarding claims and the client-address headers that apps read, because the app trusts
// the gateway's word on them. The gateway sets X-Forwarded-For, -Proto, and -Host itself.
const OWNER_OWNED_HEADERS = new Set([
  'forwarded',
  'x-forwarded-for',
  'x-forwarded-proto',
  'x-forwarded-host',
  'x-forwarded-port',
  'x-forwarded-ssl',
  'x-real-ip',
  'x-client-ip',
  'true-client-ip',
  'cf-connecting-ip',
]);

// Header prefixes that belong to calls between nodes. The app must never see them from a
// browser, because a first-party app trusts `x-peer-*` as the friend's name.
const OWNER_OWNED_PREFIXES = ['x-idk-', PEER_HEADER_PREFIX];

// A connection with no bytes in either direction for this long is closed. Long enough for
// a slow upload or a long poll; websockets are not timed.
const OWNER_IDLE_TIMEOUT_MS = 5 * 60 * 1000;

// The default ports for an upstream URL with no port.
const HTTPS_DEFAULT_PORT = 443;
const HTTP_DEFAULT_PORT = 80;

// The gate's answer when a door has no gate.
const ADMIT: AppGateResult = { admit: true };

// The answer to a request whose target is not a path, such as an absolute URL.
const NOT_A_PATH_STATUS = 400;
const NOT_A_PATH_MESSAGE = 'The request target must be a path.';

/**
 * Tell if a request target is a path (origin form), such as `/api/v1?x=1`. An absolute
 * URL or a bare authority would let the caller choose the Host that the app sees, apart
 * from the name that the gateway routed by.
 *
 * @complexity O(1)
 */
function _isOriginForm(url: string | undefined): boolean {
  return typeof url === 'string' && url.startsWith('/');
}

/**
 * The request headers for your own app: the caller's headers and cookies, with the node's
 * session cookie and the door's own cookies removed, and the forwarding headers set by the
 * gateway. The Host stays, because the app checks it.
 *
 * @complexity O(h + c) where h is the number of headers and c the number of cookies
 */
function _ownerRequestHeaders(
  req: http.IncomingMessage,
  /** The door's own cookies, such as the public apps door's cookie. The app never sees them. */
  doorCookies: readonly string[] = [],
): Record<string, string | string[]> {
  const headers = withoutHopByHop(req.headers, OWNER_OWNED_HEADERS);

  for (const name of Object.keys(headers)) {
    if (OWNER_OWNED_PREFIXES.some((prefix) => name.startsWith(prefix))) delete headers[name];
  }

  const cookie = _withoutSessionCookie(req.headers.cookie, doorCookies);

  if (cookie) headers.cookie = cookie;
  else delete headers.cookie;

  headers['x-forwarded-for'] = req.socket.remoteAddress ?? '';
  headers['x-forwarded-proto'] = 'https';

  if (req.headers.host) headers['x-forwarded-host'] = req.headers.host;

  return headers;
}

/**
 * A Cookie header without the node's session cookie and the door's own cookies, or
 * undefined when nothing is left. The app keeps its own cookies; it must never see the
 * node's session or the door's cookie.
 *
 * @complexity O(c) where c is the number of cookies
 */
function _withoutSessionCookie(header: string | undefined, doorCookies: readonly string[] = []): string | undefined {
  if (!header) return undefined;

  const removed = [SESSION_COOKIE, ...doorCookies].map((name) => `${name}=`);
  const kept = header
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c && !removed.some((prefix) => c.startsWith(prefix)));

  return kept.length > 0 ? kept.join('; ') : undefined;
}

/**
 * The request options for one call to the app at `upstream`.
 *
 * @complexity O(1)
 */
function _upstreamOptions(
  upstream: URL,
  req: http.IncomingMessage,
  headers: Record<string, string | string[]>,
): http.RequestOptions {
  return {
    protocol: upstream.protocol,
    hostname: upstream.hostname,
    port: upstream.port || (upstream.protocol === 'https:' ? HTTPS_DEFAULT_PORT : HTTP_DEFAULT_PORT),
    method: req.method,
    path: req.url,
    headers,
  };
}

/**
 * The Node client module for an upstream URL: https or http.
 *
 * @complexity O(1)
 */
function _client(upstream: URL): typeof http | typeof https {
  return upstream.protocol === 'https:' ? https : http;
}

/**
 * Send one request to your own app and stream the answer back, in both directions, with
 * no size limit. If the app does not answer, the caller gets 502 and a short message.
 *
 * @complexity O(1) memory; O(n) time where n is the bytes streamed
 */
function _forwardRequest(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  upstream: URL,
  log: FastifyBaseLogger,
  doorCookies: readonly string[],
): void {
  const headers = _ownerRequestHeaders(req, doorCookies);
  const upReq = _client(upstream).request(_upstreamOptions(upstream, req, headers), (upRes) => {
    res.writeHead(upRes.statusCode ?? 502, withoutHopByHop(upRes.headers));
    upRes.pipe(res);
  });

  upReq.setTimeout(OWNER_IDLE_TIMEOUT_MS, () => upReq.destroy(new Error('the app was idle too long')));

  upReq.on('error', (err) => {
    log.warn({ err: err.message, upstream: upstream.origin }, 'owner route: the app did not answer');

    if (!res.headersSent) {
      res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('The app did not answer. Check that it is running.');
    } else {
      res.destroy();
    }
  });

  // If you leave before the answer ends, stop the call to the app too.
  res.on('close', () => {
    if (!res.writableFinished) upReq.destroy();
  });

  req.pipe(upReq);
}

/**
 * The raw bytes of an HTTP/1.1 response head, for writing to a socket after an upgrade.
 *
 * @complexity O(h) where h is the number of headers
 */
function _responseHead(statusCode: number, statusMessage: string, rawHeaders: string[]): string {
  let head = `HTTP/1.1 ${statusCode} ${statusMessage}\r\n`;

  for (let i = 0; i < rawHeaders.length; i += 2) {
    head += `${rawHeaders[i]}: ${rawHeaders[i + 1]}\r\n`;
  }

  return `${head}\r\n`;
}

/**
 * Join a client socket and an app socket after an upgrade. When either side ends,
 * closes, or fails, both close, so no socket stays half open. A websocket closes with
 * its own frames first, so nothing is cut short.
 *
 * @complexity O(1) memory; O(n) time where n is the bytes streamed
 */
function _joinSockets(socket: Duplex, upSocket: Duplex): void {
  const closeBoth = () => {
    socket.destroy();
    upSocket.destroy();
  };

  for (const side of [socket, upSocket]) {
    side.on('end', closeBoth);
    side.on('close', closeBoth);
    side.on('error', closeBoth);
  }

  upSocket.pipe(socket).pipe(upSocket);
}

/**
 * Pass a websocket (or any HTTP upgrade) through to your own app, then join the two
 * sockets. If the app refuses the upgrade, its answer goes back and the socket closes.
 * If the app does not answer the handshake in time, the socket closes.
 *
 * @complexity O(1) memory; O(n) time where n is the bytes streamed
 */
function _forwardUpgrade(
  req: http.IncomingMessage,
  socket: Duplex,
  head: Buffer,
  upstream: URL,
  log: FastifyBaseLogger,
  doorCookies: readonly string[],
): void {
  const headers = _ownerRequestHeaders(req, doorCookies);

  headers.connection = 'Upgrade';
  headers.upgrade = req.headers.upgrade ?? '';

  const upReq = _client(upstream).request(_upstreamOptions(upstream, req, headers));

  upReq.setTimeout(OWNER_IDLE_TIMEOUT_MS, () => upReq.destroy(new Error('the app did not answer the handshake')));

  upReq.on('upgrade', (upRes, upSocket, upHead) => {
    upReq.setTimeout(0);
    socket.write(_responseHead(upRes.statusCode ?? 101, upRes.statusMessage ?? '', upRes.rawHeaders));

    if (upHead.length > 0) socket.write(upHead);
    if (head.length > 0) upSocket.write(head);

    _joinSockets(socket, upSocket);
  });

  upReq.on('response', (upRes) => {
    socket.write(_responseHead(upRes.statusCode ?? 502, upRes.statusMessage ?? '', upRes.rawHeaders));
    upRes.pipe(socket);
  });

  upReq.on('error', (err) => {
    log.warn({ err: err.message, upstream: upstream.origin }, 'owner route: the app refused the websocket');
    socket.destroy();
  });

  socket.on('error', () => upReq.destroy());
  upReq.end();
}

/** Where a request goes: one of your apps, at its upstream URL. */
export interface AppRouteTarget {
  service: string;
  upstream: string;
}

/**
 * Decide the app for a Host header, or null to let the request go on. The decision owns
 * the policy: which names, which apps. The raw request is there for a door that also
 * looks at the path or the TLS name. It must not throw.
 */
export type AppHostResolver = (host: string | undefined, req: http.IncomingMessage) => Promise<AppRouteTarget | null>;

/** A gate's answer: let the request through to the app, or answer it here. */
export type AppGateResult =
  { admit: true } | { admit: false; status: number; headers?: Record<string, string>; body?: string };

/**
 * Decide if a request for one of your apps may go through, after the resolver named the
 * app. A door that lets in only your devices checks its cookie here. It must not throw.
 */
export type AppGate = (req: http.IncomingMessage, target: AppRouteTarget) => Promise<AppGateResult>;

export interface AppRoutingOptions {
  /** Checked before each request and websocket reaches the app. No gate lets every request through. */
  gate?: AppGate;
  /** The door's own cookies, removed before the request reaches the app. */
  doorCookies?: readonly string[];
}

/**
 * Send each request whose Host the resolver names to that app, before the door's own
 * routes see it: streamed, with websockets, with the app's cookies and the gateway's
 * forwarding headers. Every other request goes on. An upgrade for any other name is
 * refused. The forwarding is the same for every door; the resolver holds the policy, so
 * the public apps door uses its own, with a gate. Used by registerOwnerHostRouting and
 * buildPublicAppsDoor.
 *
 * @complexity O(1) per request, plus the resolver
 */
export function registerAppRouting(
  app: FastifyInstance,
  resolve: AppHostResolver,
  options: AppRoutingOptions = {},
): void {
  const { gate, doorCookies = [] } = options;

  app.addHook('onRequest', async (request, reply) => {
    const target = await resolve(request.headers.host, request.raw);

    if (!target) return;

    if (!_isOriginForm(request.raw.url)) {
      return reply.status(NOT_A_PATH_STATUS).send({ error: NOT_A_PATH_MESSAGE });
    }

    const verdict = gate ? await gate(request.raw, target) : ADMIT;

    if (!verdict.admit) {
      return reply
        .status(verdict.status)
        .headers(verdict.headers ?? {})
        .send(verdict.body ?? '');
    }

    reply.hijack();
    _forwardRequest(request.raw, reply.raw, new URL(target.upstream), request.log, doorCookies);
  });

  // The door's own routes use no websockets, so an upgrade for any other name is refused.
  app.server.on('upgrade', (req: http.IncomingMessage, socket: Socket, head: Buffer) => {
    // Node removes its own error listener before this event. Without one, a reset during
    // the lookup below throws, and the whole gateway stops. A socket that stays quiet
    // through the lookup closes.
    socket.on('error', () => socket.destroy());
    socket.setTimeout(OWNER_IDLE_TIMEOUT_MS, () => socket.destroy());

    resolve(req.headers.host, req)
      .then(async (target) => {
        const verdict = target && gate ? await gate(req, target) : ADMIT;

        // The caller may have left during the lookup. Then there is nothing to join.
        if (!target || !verdict.admit || !_isOriginForm(req.url) || socket.destroyed) {
          socket.destroy();
          return;
        }

        socket.setTimeout(0);
        _forwardUpgrade(req, socket, head, new URL(target.upstream), app.log, doorCookies);
      })
      .catch((err) => {
        app.log.error({ err }, 'owner route: the service lookup failed');
        socket.destroy();
      });
  });
}

export interface OwnerHostRoutingOptions {
  /** The node's own hash, such as `5cfb2ca8`. Another hash is never answered. */
  ownHashDomain: string;
  servicesDb: Pick<ServicesDb, 'getByName' | 'getByPublicHost'>;
}

// A failed lookup of a public name is logged at most this often, so a database outage does
// not fill the log with one line for each request.
const LOOKUP_FAILURE_LOG_INTERVAL_MS = 60 * 1000;

/**
 * True when the service is one that the owner may reach by name: on, and a `host` service.
 *
 * @complexity O(1)
 */
function _routableByName(row: Service | null): row is Service {
  return row !== null && row.enabled && row.exposure === 'host';
}

/**
 * Send each request for one of your own `host` services to that service, before the admin
 * app sees it: at `<service>.<own hash>.idknet`, and at the public name stored with the
 * service when you added it in the easy mode, such as `<service>.<duck>.duckdns.org`. Both
 * names follow the same rules. A stored public name keeps working after a mode change or a
 * new Duck DNS name, so an app keeps its name. Every other request goes on to the admin
 * app. The table is read on each request, so a new service works with no restart. idk-net
 * asks for no sign-in here: the app has its own, and the admin door is for your home
 * network only. A failed lookup of a public name counts as no app, and is logged. Used by
 * buildAdminApp.
 *
 * @complexity O(1) per request, plus one table lookup for a host that could be an app's name
 */
export function registerOwnerHostRouting(app: FastifyInstance, options: OwnerHostRoutingOptions): void {
  let lastFailureLog = 0;
  const lookupUpstream = async (service: string): Promise<string | null> => {
    const row = await options.servicesDb.getByName(service);

    return _routableByName(row) ? row.upstreamUrl : null;
  };
  const resolvePublicName = async (host: string | undefined): Promise<AppRouteTarget | null> => {
    const candidate = publicNameCandidate(host);

    if (!candidate) return null;

    try {
      const row = await options.servicesDb.getByPublicHost(candidate);

      return _routableByName(row) ? { service: row.name, upstream: row.upstreamUrl } : null;
    } catch (err) {
      if (Date.now() - lastFailureLog >= LOOKUP_FAILURE_LOG_INTERVAL_MS) {
        lastFailureLog = Date.now();
        app.log.error({ err }, 'owner route: the lookup of a public name failed; the request goes to the admin app');
      }

      return null;
    }
  };

  registerAppRouting(
    app,
    async (host) =>
      (await resolveOwnerServiceTarget(host, options.ownHashDomain, lookupUpstream)) ?? (await resolvePublicName(host)),
  );
}

// Implementation details exposed for unit testing
export const _test = {
  ownerRequestHeaders: _ownerRequestHeaders,
  withoutSessionCookie: _withoutSessionCookie,
  isOriginForm: _isOriginForm,
};
