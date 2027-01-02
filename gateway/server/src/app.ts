import Fastify, {
  type FastifyBaseLogger,
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
  type FastifyServerOptions,
} from 'fastify';
import proxy from '@fastify/http-proxy';
import fastifyStatic from '@fastify/static';
import cookie from '@fastify/cookie';
import jwt from '@fastify/jwt';
import { registerAuthRoutes, type AuthDb } from './auth/routes.js';
import { createSessionMiddleware, authenticateLiveSession } from './auth/middleware.js';
import { SESSION_COOKIE } from './constants.js';
import { registerIdentityRoutes, registerIdentityInternalRoutes } from './identity/routes.js';
import type { IdentityService } from './identity/service.js';
import type { ConnectivityLoop } from './identity/connectivity-loop.js';
import type { NotificationService } from './notification/service.js';
import { registerTrustStoreInternalRoutes, registerTrustStoreAdminRoutes } from './trust-store/routes.js';
import { registerPeerRpcRoutes } from './peer-rpc/routes.js';
import { registerFriendsDoorDeviceRpc, registerCaCheckRoute } from './device-rpc/routes.js';
import { registerDevicesRoutes } from './identity/devices-routes.js';
import { registerServicesAdminRoutes, type AppsNetwork } from './services/routes.js';
import { registerOwnerTunnelRoutes } from './owner-tunnel/routes.js';
import type { OwnerTunnelService } from './owner-tunnel/service.js';
import { registerTunnelDeviceHook, type IdentifyTunnelDevice } from './auth/tunnel-access.js';
import type { TrustStoreDb } from './db/trust-store-db.js';
import type { TrustedDevicesDb } from './db/trusted-devices-db.js';
import type { EnrollCodesDb } from './db/enroll-codes-db.js';
import type { ServicesDb } from './db/services-db.js';
import { registerOutboundProxy } from './proxy/outbound.js';
import { registerInboundRouter } from './proxy/inbound.js';
import type { CallLimits } from './proxy/call-limits.js';
import { friendServiceLookup } from './services/friend-access.js';
import { registerOwnerHostRouting } from './proxy/owner-host.js';
import { isIdknetName, publicNameCandidate } from './proxy/idknet-host.js';
import { PEER_HEADER_PREFIX } from './proxy/relay.js';
import { DOOR_TLS_OPTIONS } from './tls/policy.js';
import type { DoorSniCallback } from './tls/door-certs.js';

// The friends' door logs at info: one line for each friend's call, warnings, and errors.
// No line holds a request object, so no line holds a query.
const PEER_LOGGER = { level: 'info' };

// An error at or above this status is the door's own fault: it logs the error, and the
// caller gets a plain answer with no error text.
const SERVER_ERROR_STATUS = 500;

// The friends' door faces the internet. A caller must send a whole request in this time,
// so a slow caller can not hold connections open for ever: Fastify turns off Node's own
// timeout. Node checks it every 30 seconds, so a slow request ends within 90 seconds.
export const PEER_REQUEST_TIMEOUT_MS = 60_000;

// A connection with no bytes in either way for this time closes. The request timeout ends
// only a slow request; a caller that stops reading the answer would otherwise hold its
// place in the inbound limits for as long as it likes. Longer than the request timeout and
// the 30 s an app may take to answer, so a call that works never meets it.
export const PEER_CONNECTION_TIMEOUT_MS = 120_000;

/**
 * Shared TLS materials accepted by either app builder. When provided, the
 * Fastify instance binds with HTTPS using these PEM-encoded values. The name
 * check, when given, picks another certificate by the name the caller asks for
 * (see tls/door-certs.ts).
 */
export interface TlsOptions {
  cert: string;
  key: string;
  SNICallback?: DoorSniCallback;
}

/**
 * Options for the peer-facing app — everything an external peer or a Docker-
 * internal service needs to talk to. Excludes anything admin-only.
 */
export interface PeerAppOptions {
  /** The door's log. Default: info. Tests pass false to keep output quiet, or a stream to read it. */
  logger?: FastifyServerOptions['logger'];
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  trustedDevicesDb: TrustedDevicesDb;
  /** The services table. The road screen lists it, and the inbound router reads it on each friend's call. */
  servicesDb: ServicesDb;
  ownHashDomain: string;
  /** Service name to upstream URL, built from the enabled services at boot. */
  serviceMap: Record<string, string>;
  /** The limits on friends' calls to your apps. Give both friends' doors the same set, so a friend can not use each door's share. */
  inboundLimits: CallLimits;
  allowedInternalCidrs?: string[];
  https?: TlsOptions;
  /** Signs the device session cookie. The same secret as the admin door. */
  jwtSecret: string;
}

/**
 * Options for the admin-facing app — the surface a human admin (or their PWA)
 * reaches over the LAN-only listener. Excludes peer-rpc and inbound/outbound
 * Host-header routing; those are peer concerns.
 */
export interface AdminAppOptions {
  staticDir: string;
  jwtSecret: string;
  authDb: AuthDb;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  trustedDevicesDb: TrustedDevicesDb;
  enrollCodesDb: EnrollCodesDb;
  /** The services table, which the Services page edits. */
  servicesDb: ServicesDb;
  serviceMap: Record<string, string>;
  /** The node's own hash. When set, the door sends `<service>.<hash>.idknet` to your `host` services. */
  ownHashDomain?: string;
  /** The network that app containers share with the gateway, for the setup page's commands. */
  apps?: AppsNetwork;
  https?: TlsOptions;
  connectivityLoop?: ConnectivityLoop;
  notificationService?: NotificationService;
  /** The Let's Encrypt check, run at once when Settings change the trust mode or Duck DNS. */
  letsEncrypt?: { triggerNow(): Promise<void> };
  /** The host LAN IP from the sidecar, so Settings can link to the LAN address. */
  lanIp?: string | null;
  /** The port that the router opens to the public apps door. Links to your apps' public names name it. */
  publicAppsOutsidePort?: number;
  /** Signs a new personal-CA certificate when an address changes, and swaps it into the doors. */
  servingCert?: { refresh(): Promise<void> };
  caOverlap?: { sync(): Promise<void> };
  /** The WireGuard tunnel for your devices. Absent when the node runs without it. */
  ownerTunnel?: OwnerTunnelService;
  /** Names the active tunnel device behind a connection. Absent when the node runs without the tunnel. */
  identifyTunnelDevice?: IdentifyTunnelDevice;
}

/**
 * Strip incoming x-peer-* headers, so a caller can never claim to be a friend to the app.
 * Only the inbound router sets them, after it verifies the friend.
 *
 * @complexity O(n) where n is number of headers
 */
function stripPeerHeaders(request: { headers: Record<string, unknown> }): void {
  for (const key of Object.keys(request.headers)) {
    if (key.startsWith(PEER_HEADER_PREFIX)) {
      delete request.headers[key];
    }
  }
}

/**
 * True when a call carries a friend's node signature header. Used by the path proxy, which
 * only your own session may use. A header that is present but empty counts too, so the
 * check fails closed.
 *
 * @complexity O(1)
 */
function hasFriendSignature(request: FastifyRequest): boolean {
  return request.headers['x-idk-signature'] !== undefined || request.headers['x-idk-publickey'] !== undefined;
}

/**
 * Register service proxies (/<service-name>/*) for your own session: a password session,
 * or a trusted device. Shared by both doors, so the road screen's "Open" links work on the
 * friends' door. A friend's node never uses this path: it reaches an app by name, through
 * the inbound router, which checks the services table, the refused paths, and the limits,
 * and logs the call. So a call with a friend's signature gets 403 here, also with your
 * session: it shows a caller that went the wrong way.
 *
 * @complexity O(n) where n is number of services in the map
 */
function registerServiceProxies(
  app: FastifyInstance,
  serviceMap: Record<string, string>,
  trustedDevicesDb: TrustedDevicesDb,
  options: {
    /**
     * Answer 404 to any `.idknet` Host. True on the peer door: a friend's node reaches an app
     * only at `<service>.<hash>.idknet`, through the inbound router. The path proxy cuts the
     * prefix, so a federation request would reach the app changed. The admin door keeps
     * `.idknet` names for you.
     */
    refuseIdknetHosts?: boolean;
    /**
     * True when the Host is one of your apps' public names, such as
     * `social.alice.duckdns.org`. Set on the peer door, which answers 404 to such a Host
     * for the same reason as `.idknet` names.
     */
    isPublicAppName?: (host: string | undefined) => Promise<boolean>;
  } = {},
): void {
  const { refuseIdknetHosts = false, isPublicAppName } = options;

  for (const [name, upstream] of Object.entries(serviceMap)) {
    app.register(async function serviceProxy(app) {
      const requireLiveSession = createSessionMiddleware(app, trustedDevicesDb);

      app.register(proxy, {
        upstream,
        prefix: `/${name}`,
        // No lines for each call: they would only repeat the door's own lines.
        disableRequestLogging: true,
        preHandler: async (request, reply) => {
          if (refuseIdknetHosts && isIdknetName(request.headers.host)) {
            request.log.debug({ host: request.headers.host }, 'service proxy: .idknet host refused on the peer door');
            return reply.status(404).send({ error: 'Not found' });
          }

          if (isPublicAppName && (await isPublicAppName(request.headers.host))) {
            request.log.debug(
              { host: request.headers.host },
              "service proxy: an app's public name refused on the peer door",
            );
            return reply.status(404).send({ error: 'Not found' });
          }

          if (hasFriendSignature(request)) {
            request.log.info({ service: name }, "service proxy: a friend's signature refused");
            return reply.status(403).send({ error: 'Friends use the app name', reason: 'use <service>.<hash>.idknet' });
          }

          stripPeerHeaders(request);
          await requireLiveSession(request, reply);
        },
      });
    });
  }
}

/**
 * A check for the peer door: is this Host one of your apps' stored public names? A failed
 * lookup counts as yes, so the door refuses the name, and is logged. Used by buildPeerApp.
 *
 * @complexity O(1) plus one table lookup for a host that could be an app's name
 */
function publicAppNameCheck(
  servicesDb: Pick<ServicesDb, 'getByPublicHost'>,
  log: FastifyBaseLogger,
): (host: string | undefined) => Promise<boolean> {
  return async (host) => {
    const candidate = publicNameCandidate(host);

    if (!candidate) return false;

    try {
      return (await servicesDb.getByPublicHost(candidate)) !== null;
    } catch (err) {
      log.error({ err }, "service proxy: the lookup of an app's public name failed; the name is refused");
      return true;
    }
  };
}

/**
 * Answer an error on the friends' door, and log a server error. With request logging off,
 * Fastify's own handler logs nothing, so the door logs the error here. The line holds no
 * request object, so the query stays out of the log. A 5xx answer never holds the error's text.
 * Used by buildPeerApp.
 *
 * @complexity O(1)
 */
function peerErrorHandler(err: FastifyError, request: FastifyRequest, reply: FastifyReply): FastifyReply {
  // Fastify's rule: the error's own status, or the status already set, or 500.
  const fallback = reply.statusCode >= 400 ? reply.statusCode : SERVER_ERROR_STATUS;
  const status = err.statusCode !== undefined && err.statusCode >= 400 ? err.statusCode : fallback;

  if (status < SERVER_ERROR_STATUS) {
    // A client error, such as a body that fails validation. Sending the error passes it on
    // to Fastify's own handler, which sets the status and the message, and logs nothing.
    request.log.debug({ status, code: err.code }, "friends' door: client error");
    return reply.send(err);
  }

  request.log.error({ err }, "friends' door: request failed");
  return reply.status(status).send({ error: 'The request failed' });
}

/**
 * Build the peer-facing Fastify app: handles inbound peer traffic (peer-rpc, and
 * friends' calls to your apps by name), device RPC from your trusted devices,
 * and outbound Host: *.idknet proxying for local Docker services. Plus the
 * internal trust-store lookups that sibling Docker services use.
 *
 * Used by the entry point for the HTTP and HTTPS peer listeners. Does NOT
 * register the admin surface — that's buildAdminApp.
 *
 * @complexity O(1)
 */
export function buildPeerApp(options: PeerAppOptions): FastifyInstance {
  const base = {
    requestTimeout: PEER_REQUEST_TIMEOUT_MS,
    connectionTimeout: PEER_CONNECTION_TIMEOUT_MS,
    logger: options.logger ?? PEER_LOGGER,
    // The inbound router writes one line for each friend's call, so Fastify's own lines
    // would only repeat it, with the query.
    disableRequestLogging: true,
  };
  const app: FastifyInstance = options.https
    ? Fastify({ ...base, https: { ...DOOR_TLS_OPTIONS, ...options.https } })
    : Fastify(base);

  app.setErrorHandler(peerErrorHandler);
  app.register(cookie);
  app.register(jwt, { secret: options.jwtSecret });

  app.register(registerOutboundProxy, {
    trustStoreDb: options.trustStoreDb,
    identityService: options.identityService,
    ownHashDomain: options.ownHashDomain,
    allowedInternalCidrs: options.allowedInternalCidrs,
  });

  app.register(registerInboundRouter, {
    ownHashDomain: options.ownHashDomain,
    lookupService: friendServiceLookup(options.servicesDb),
    trustStoreDb: options.trustStoreDb,
    limits: options.inboundLimits,
  });

  app.register(async function trustStoreInternalPlugin(app) {
    await registerTrustStoreInternalRoutes(app, options.trustStoreDb, options.allowedInternalCidrs);
  });

  app.register(async function identityInternalPlugin(app) {
    await registerIdentityInternalRoutes(app, options.identityService, options.allowedInternalCidrs);
  });

  app.register(async function peerRpcPlugin(app) {
    await registerPeerRpcRoutes(app, options.trustStoreDb, options.identityService);
  });

  // Device RPC: the road actions, each signed by a trusted device's key. A device
  // is enrolled once on the admin door, and its key then works from anywhere
  // through these routes.
  app.register(async function deviceRpcPlugin(app) {
    await registerFriendsDoorDeviceRpc(app, {
      trustedDevicesDb: options.trustedDevicesDb,
      identityService: options.identityService,
      trustStoreDb: options.trustStoreDb,
      servicesDb: options.servicesDb,
      ownHashDomain: options.ownHashDomain,
    });
  });

  registerServiceProxies(app, options.serviceMap, options.trustedDevicesDb, {
    refuseIdknetHosts: true,
    isPublicAppName: publicAppNameCheck(options.servicesDb, app.log),
  });

  // The start page. A service visit with no session, or a refused one, is sent here.
  app.get('/', async (_request, reply) => reply.type('text/html').send(PUBLIC_DOOR_START_PAGE));

  return app;
}

// What a person sees on the public door's start page: no node details, only the way in.
const PUBLIC_DOOR_START_PAGE =
  '<!doctype html><meta name="viewport" content="width=device-width"><title>Sign in from your app</title>' +
  "<p>To open a service here, open your node's app, and tap Open next to the service.</p>";

export interface ServiceDoorOptions {
  /** The service's address inside your network. */
  upstream: string;
  /** Verifies the session cookie. The same secret as the admin door. */
  jwtSecret: string;
  /** Checks that a trusted device's session still belongs to an enrolled device. */
  trustedDevicesDb: Pick<TrustedDevicesDb, 'isActive'>;
  https?: TlsOptions;
}

/**
 * Remove the node's session cookie from a request, so the service behind the door
 * never sees it. Other cookies pass through, because they belong to the service.
 *
 * @complexity O(n) where n is the number of cookies
 */
function stripIdkSession(request: FastifyRequest): void {
  const header = request.headers.cookie;

  if (!header) return;

  const kept = header
    .split(';')
    .map((c) => c.trim())
    .filter((c) => c && !c.startsWith(`${SESSION_COOKIE}=`));

  if (kept.length > 0) request.headers.cookie = kept.join('; ');
  else delete request.headers.cookie;
}

/**
 * Build a door for one service on a port of its own. The whole listener maps to the
 * service at the root path, so an app with absolute URLs at `/` works, which the
 * `/<name>/` prefix proxy cannot give it. Only you may enter: a session from the
 * admin door or from a trusted device, never a friend's node and never the public.
 * The session cookie is removed before the request is forwarded, and websockets
 * pass through for live updates.
 *
 * The entry point does not start this door yet. When it does, it must bind it to a
 * listener that the public internet cannot reach, because the door has no other check.
 *
 * @complexity O(1)
 */
export function buildServiceDoorApp(options: ServiceDoorOptions): FastifyInstance {
  const app: FastifyInstance = options.https
    ? Fastify({ https: { ...DOOR_TLS_OPTIONS, ...options.https } })
    : Fastify();

  app.register(cookie);
  app.register(jwt, { secret: options.jwtSecret });

  app.register(proxy, {
    upstream: options.upstream,
    websocket: true,
    preHandler: async (request, reply) => {
      if (!(await authenticateLiveSession(app, request, options.trustedDevicesDb))) {
        return reply.status(401).send({ error: 'Authentication required' });
      }

      stripIdkSession(request);
    },
  });

  return app;
}

/**
 * Build the admin-facing Fastify app: serves the React admin UI, the
 * password-auth flow, identity/peer admin endpoints, and the same service
 * proxies the PWA uses to reach configured services.
 *
 * Bound to a LAN-only listener at the entry point — never expose its port to
 * the public internet. (Docker NAT means the gateway can't enforce LAN-only
 * itself; the structural fix is to not publish this listener's port to the
 * public internet.)
 *
 * @complexity O(1)
 */
export function buildAdminApp(options: AdminAppOptions): FastifyInstance {
  const app: FastifyInstance = options.https
    ? Fastify({ https: { ...DOOR_TLS_OPTIONS, ...options.https } })
    : Fastify();

  // Your own apps by name come first: a request for `<service>.<hash>.idknet`, or for an
  // app's stored public name such as `<service>.<duck>.duckdns.org`, never reaches the admin app.
  if (options.ownHashDomain) {
    registerOwnerHostRouting(app, { ownHashDomain: options.ownHashDomain, servicesDb: options.servicesDb });
  }

  app.register(cookie);
  app.register(jwt, { secret: options.jwtSecret });

  // A password sign-in made through the tunnel works only through that device's tunnel, so
  // the door names the tunnel device behind each request. The check reads the socket.
  const identifyTunnelDevice = options.identifyTunnelDevice;

  if (identifyTunnelDevice) registerTunnelDeviceHook(app, (request) => identifyTunnelDevice(request.socket));

  // Serve gateway admin client at /admin/
  app.register(fastifyStatic, {
    root: options.staticDir,
    prefix: '/admin/',
    wildcard: false,
  });

  // SPA fallback: serve index.html for /admin/* routes that don't match static files.
  app.get('/admin/*', async (_request, reply) => {
    return reply.sendFile('index.html', options.staticDir);
  });

  // Redirect root to admin UI.
  app.get('/', async (_request, reply) => {
    return reply.redirect('/admin/');
  });

  // A typed or bookmarked /admin, with no trailing slash, opens the admin UI too.
  app.get('/admin', async (request, reply) => {
    const query = request.url.slice('/admin'.length);
    return reply.redirect(`/admin/${query}`);
  });

  app.register(async function authPlugin(app) {
    await registerAuthRoutes(app, options.authDb, options.identityService);
  });

  app.register(async function identityPlugin(app) {
    await registerIdentityRoutes(
      app,
      options.identityService,
      options.trustStoreDb,
      options.connectivityLoop,
      options.notificationService,
      {
        letsEncrypt: options.letsEncrypt,
        lanIp: options.lanIp,
        publicAppsOutsidePort: options.publicAppsOutsidePort,
        servingCert: options.servingCert,
        caOverlap: options.caOverlap,
        trustedDevicesDb: options.trustedDevicesDb,
      },
    );
  });

  app.register(async function trustStoreAdminPlugin(app) {
    await registerTrustStoreAdminRoutes(app, options.trustStoreDb, options.identityService);
  });

  // Device enrollment and management. You make a one-time code here with your
  // password session, and the new phone redeems it. Device RPC itself lives on
  // the peer door, so an enrolled phone works from anywhere.
  app.register(async function devicesAdminPlugin(app) {
    await registerDevicesRoutes(app, {
      trustedDevicesDb: options.trustedDevicesDb,
      enrollCodesDb: options.enrollCodesDb,
    });
  });

  // The CA test: a trusted device's signed request reaches this door only when the device
  // trusts the current CA, because this door sends only that CA's chain.
  app.register(async function caCheckPlugin(app) {
    await registerCaCheckRoute(app, {
      trustedDevicesDb: options.trustedDevicesDb,
      identityService: options.identityService,
    });
  });

  // The services table: list, add, change, and remove, with a password session.
  // The path routes below are built from the table at boot, so a change to a path
  // service takes effect at the next restart. A `host` service works at once.
  app.register(async function servicesAdminPlugin(app) {
    await registerServicesAdminRoutes(app, options.servicesDb, {
      ownHashDomain: options.ownHashDomain,
      lanIp: options.lanIp ?? null,
      publicAppsOutsidePort: options.publicAppsOutsidePort,
      apps: options.apps,
      getPublicAppDomain: () => options.identityService.getPublicAppDomain(),
    });
  });

  // Your devices on the WireGuard tunnel: list, add (the config comes back once), and
  // revoke, with a password session. The tunnel itself ends at this door.
  app.register(async function ownerTunnelPlugin(app) {
    await registerOwnerTunnelRoutes(app, { ownerTunnel: options.ownerTunnel ?? null });
  });

  // Both doors serve the path proxy to your own session, so you reach your services from
  // any place your browser or phone can reach a door.
  registerServiceProxies(app, options.serviceMap, options.trustedDevicesDb);

  return app;
}
