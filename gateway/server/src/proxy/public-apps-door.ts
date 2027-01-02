// The public apps door: in the easy mode, your apps answer on the internet at their public
// names, such as `social.alice.duckdns.org`, and only your own devices get in (D19). A
// device proves itself once for each app name: the door sends the browser to the device
// check at the bare Duck DNS name, the device key signs a request there, and the browser
// comes back with a one-time code. The door swaps the code for a cookie for that app name.
// The bare Duck DNS name also serves the road screen and its signed calls (D18). The admin
// API is never on this door.
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import type { TLSSocket } from 'node:tls';
import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { Service, ServicesDb } from '../db/services-db.js';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import type { EnrollCodesDb } from '../db/enroll-codes-db.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';
import { registerAppsDoorDeviceRpc } from '../device-rpc/routes.js';
import { createNonceStore } from '../device-crypto/nonce-store.js';
import { verifySignedDeviceRequest } from '../device-crypto/verify-request.js';
import { redeemEnrollCode, type EnrollRefusal, NICKNAME_MAX_LEN } from '../identity/enroll.js';
import { DOOR_TLS_OPTIONS } from '../tls/policy.js';
import type { DoorSniCallback } from '../tls/door-certs.js';
import { publicNameCandidate } from './idknet-host.js';
import {
  registerAppRouting,
  type AppGate,
  type AppGateResult,
  type AppHostResolver,
  type AppRouteTarget,
} from './owner-host.js';
import {
  APP_DOOR_COOKIE,
  COOKIE_MAX_AGE_SECONDS,
  cookieValue,
  doorCookieKey,
  doorSetCookie,
  readDoorCookie,
  signDoorCookie,
} from './door-cookie.js';
import { createCodeStore, createTrustCache } from './door-stores.js';
import {
  CALLBACK_PATH,
  CHECK_PATH,
  CODE_GONE_PAGE,
  CODE_PATH,
  CODE_USED_MESSAGE,
  DEVICE_REVOKED_PAGE,
  DOOR_PATH_PREFIX,
  ENROLL_PATH,
  JSQR_PATH,
  TRUST_PATH,
  checkPage,
  safeTrustNext,
  sendPage,
  trustPage,
} from './public-apps-door-pages.js';
import { registerRoadScreen } from './public-apps-door-road.js';

export { APP_DOOR_COOKIE } from './door-cookie.js';

// A path to return to longer than this is refused and replaced with `/`.
const NEXT_MAX_LENGTH = 2048;
const NEXT_FALLBACK = '/';

// The door faces the internet, like the friends' door, with the same limits on slow callers.
const DOOR_REQUEST_TIMEOUT_MS = 60_000;
const DOOR_CONNECTION_TIMEOUT_MS = 120_000;

// jsQR changes only with a new image, so a browser may keep it for a day.
const JSQR_MAX_AGE_SECONDS = 24 * 60 * 60;

// The answers for a request the door does not let in.
const TLS_NAME_MISMATCH_STATUS = 421;
const NOT_FOUND_BODY = { error: 'Not found' };
const NOT_SIGNED_IN_BODY = JSON.stringify({ error: 'Open this app in your browser first, to check your device.' });

// What the trust page says for each refused code or key, in plain words.
const ENROLL_REFUSALS: Record<EnrollRefusal, { status: number; message: string }> = {
  'missing-code': { status: 400, message: 'Type the code from your admin page.' },
  'bad-nickname': { status: 400, message: `Give this device a name, up to ${NICKNAME_MAX_LEN} characters.` },
  'missing-key': { status: 400, message: 'This browser could not make a key. Try another browser.' },
  'key-not-json': { status: 400, message: 'This browser could not make a key. Try another browser.' },
  'key-not-p256': { status: 400, message: 'This browser could not make a key. Try another browser.' },
  'already-enrolled': { status: 409, message: 'This device is trusted already. Open your app again.' },
  'code-refused': { status: 403, message: CODE_USED_MESSAGE },
};

/** TLS materials for the door, the same shape as the other HTTPS doors. */
export interface PublicAppsDoorTls {
  cert: string;
  key: string;
  SNICallback?: DoorSniCallback;
}

/** The road screen at the bare Duck DNS name, and what its signed calls need. */
export interface RoadScreenDoorOptions {
  /** The built admin client. The door serves its files, never the admin API. */
  staticDir: string;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  /** The admin page's origin at home, such as `https://alice-admin.duckdns.org`, or null when there is no admin name. */
  getAdminOrigin: () => Promise<string | null>;
}

export interface PublicAppsDoorOptions {
  /** The services table. The door answers only the stored public name of an enabled `host` app. */
  servicesDb: ServicesDb;
  /** Your trusted devices: the device check reads the key, and each request checks the device is still trusted. */
  trustedDevicesDb: TrustedDevicesDb;
  /** The one-time codes you make on the admin page. The trust page only redeems them. */
  enrollCodesDb: EnrollCodesDb;
  /** The bare Duck DNS name in the easy mode, such as `alice.duckdns.org`, or null in the private mode. */
  getPublicAppDomain: () => Promise<string | null>;
  /** The node's secret. The door's cookie key comes from it. */
  jwtSecret: string;
  https?: PublicAppsDoorTls;
  /** The door's log. Default: info. Tests pass false. */
  logger?: FastifyServerOptions['logger'];
  /** The TLS name the caller asked for. Default: the TLS socket's name. Tests give their own, because they use no TLS. */
  servernameOf?: (req: http.IncomingMessage) => string | undefined;
  /** jsQR's browser build, for the trust page's scanner on a browser with no QR reader of its own. */
  jsqrFile?: string;
  /** The port that the router opens to this door on the internet. Default 443. Links name it when it is not 443. */
  outsidePort?: number;
  /** The road screen at the bare Duck DNS name (D18). Without it, the bare name has only the door's own pages. */
  roadScreen?: RoadScreenDoorOptions;
}

const DEFAULT_OUTSIDE_PORT = 443;

/**
 * The https origin of a name on this door, as a browser on the internet reaches it.
 * The router may open a port other than 443, for example when another server at home has 443.
 *
 * @complexity O(1)
 */
function _doorOrigin(host: string, outsidePort: number): string {
  return outsidePort === DEFAULT_OUTSIDE_PORT ? `https://${host}` : `https://${host}:${outsidePort}`;
}

/**
 * A Host header or a TLS name in lower case, with no port and no trailing dot.
 *
 * @complexity O(n) where n is the length of the name
 */
function _hostOnly(host: string | undefined): string {
  if (!host) return '';

  const lower = host.toLowerCase();
  // An IPv6 address in brackets keeps its colons.
  const name = lower.startsWith('[') ? lower.slice(0, lower.indexOf(']') + 1) : lower.split(':')[0];

  return name.replace(/\.$/, '');
}

/**
 * The TLS name of a connection, or undefined with no TLS.
 *
 * @complexity O(1)
 */
function _socketServername(req: http.IncomingMessage): string | undefined {
  const name = (req.socket as Partial<TLSSocket>).servername;

  return typeof name === 'string' && name !== '' ? name : undefined;
}

/**
 * Tell if the Host names the same name as the TLS name. Without this, a caller could open a
 * TLS connection for one name and ask for another, so one name's cookie or certificate would
 * vouch for another name. A connection with no TLS name fails.
 *
 * @complexity O(n) where n is the length of the names
 */
function _hostMatchesServername(host: string | undefined, servername: string | undefined): boolean {
  return servername !== undefined && _hostOnly(host) !== '' && _hostOnly(host) === _hostOnly(servername);
}

/**
 * The path to return to after the device check, if it is a path on the same name, or `/`.
 * Only a plain path passes, so the door never sends you to another site.
 *
 * @complexity O(n) where n is the length of the path
 */
function _safeNext(next: unknown): string {
  if (typeof next !== 'string' || next.length === 0 || next.length > NEXT_MAX_LENGTH) return NEXT_FALLBACK;

  // `//host` and `/\host` mean another site to a browser; control characters can split a header.
  if (!next.startsWith('/') || next.startsWith('//') || next.includes('\\') || /[\u0000-\u001f\u007f]/.test(next)) {
    return NEXT_FALLBACK;
  }

  if (next.startsWith(DOOR_PATH_PREFIX)) return NEXT_FALLBACK;

  const base = 'https://next.invalid';

  return new URL(next, base).origin === base ? next : NEXT_FALLBACK;
}

/**
 * Tell if a request is a page visit in a browser, which the door can send to the device
 * check. Any other request, such as a script's call, gets 401.
 *
 * @complexity O(1)
 */
function _isPageVisit(req: http.IncomingMessage): boolean {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;

  const mode = req.headers['sec-fetch-mode'];

  if (typeof mode === 'string') return mode === 'navigate';

  return (req.headers.accept ?? '').includes('text/html');
}

/**
 * True when the app is one the door may open by its public name: on, and a `host` app.
 *
 * @complexity O(1)
 */
function _routable(row: Service | null): row is Service {
  return row !== null && row.enabled && row.exposure === 'host';
}

/**
 * Build the public apps door. In the easy mode, it answers each enabled app's stored public
 * name, only for your trusted devices, and at the bare Duck DNS name the device check, the
 * trust page, and the road screen with its signed calls. Every other request gets 404: any
 * other name, `.idknet` names, IP addresses, and every name in the private mode. A Host that
 * is not the TLS name gets 421. The admin API is not on this door. Used by the entry point,
 * on its own port.
 *
 * @complexity O(1) to build; each request costs one or two table reads
 */
export function buildPublicAppsDoor(options: PublicAppsDoorOptions): FastifyInstance {
  const outsidePort = options.outsidePort ?? DEFAULT_OUTSIDE_PORT;
  const { servicesDb, trustedDevicesDb, getPublicAppDomain } = options;
  const servernameOf = options.servernameOf ?? _socketServername;
  const base = {
    requestTimeout: DOOR_REQUEST_TIMEOUT_MS,
    connectionTimeout: DOOR_CONNECTION_TIMEOUT_MS,
    logger: options.logger ?? { level: 'info' },
    disableRequestLogging: true,
  };
  const app: FastifyInstance = options.https
    ? Fastify({ ...base, https: { ...DOOR_TLS_OPTIONS, ...options.https } })
    : Fastify(base);
  const cookieKey = doorCookieKey(options.jwtSecret);
  const nonces = createNonceStore();
  const codes = createCodeStore();
  const isTrusted = createTrustCache((deviceId) => trustedDevicesDb.isActive(deviceId));
  let jsqr: Promise<string> | null = null;

  // The app for a public name in the easy mode, or null. A failed lookup counts as no app.
  const appFor = async (host: string, domain: string, log: FastifyBaseLogger): Promise<AppRouteTarget | null> => {
    const candidate = publicNameCandidate(host);

    if (!candidate || candidate === domain) return null;

    try {
      const row = await servicesDb.getByPublicHost(candidate);

      return _routable(row) ? { service: row.name, upstream: row.upstreamUrl } : null;
    } catch (err) {
      log.error({ err }, "public apps door: the lookup of an app's public name failed");
      return null;
    }
  };

  // The bare Duck DNS name when the easy mode is on and the request asks for it, or null.
  const bareDomainFor = async (host: string | undefined): Promise<string | null> => {
    const domain = await getPublicAppDomain();

    return domain && _hostOnly(host) === domain ? domain : null;
  };

  // Each request must ask for the same name as its TLS connection. A websocket upgrade does
  // not pass through this hook, so the resolver below checks the name again.
  app.addHook('onRequest', async (request, reply) => {
    if (!_hostMatchesServername(request.headers.host, servernameOf(request.raw))) {
      return reply.status(TLS_NAME_MISMATCH_STATUS).send({ error: 'The Host does not match the TLS name' });
    }
  });

  const resolve: AppHostResolver = async (host, req) => {
    if (!_hostMatchesServername(host, servernameOf(req)) || (req.url ?? '').startsWith(DOOR_PATH_PREFIX)) {
      return null;
    }

    const domain = await getPublicAppDomain();

    return domain ? appFor(_hostOnly(host), domain, app.log) : null;
  };

  // Let in a device with a good cookie for this name. Send a page visit with no cookie to the
  // device check, and answer anything else with 401.
  const gate: AppGate = async (req): Promise<AppGateResult> => {
    const host = _hostOnly(req.headers.host);
    const deviceId = readDoorCookie(cookieKey, cookieValue(req.headers.cookie, APP_DOOR_COOKIE), host, Date.now());

    if (deviceId && (await isTrusted(deviceId))) return { admit: true };

    const domain = await getPublicAppDomain();

    if (domain && _isPageVisit(req)) {
      const query = new URLSearchParams({ host, next: _safeNext(req.url) });

      return {
        admit: false,
        status: 302,
        headers: { location: `${_doorOrigin(domain, outsidePort)}${CHECK_PATH}?${query}`, 'cache-control': 'no-store' },
      };
    }

    return {
      admit: false,
      status: 401,
      headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
      body: NOT_SIGNED_IN_BODY,
    };
  };

  registerAppRouting(app, resolve, { gate, doorCookies: [APP_DOOR_COOKIE] });

  // The device check page, at the bare Duck DNS name only.
  app.get(CHECK_PATH, async (request, reply) => {
    if (!(await bareDomainFor(request.headers.host))) return reply.status(404).send(NOT_FOUND_BODY);

    return sendPage(reply, 200, checkPage);
  });

  // The trust page, at the bare Duck DNS name only. A device's key belongs to the name where
  // the device made it, so the device check here needs a key made here.
  app.get(TRUST_PATH, async (request, reply) => {
    if (!(await bareDomainFor(request.headers.host))) return reply.status(404).send(NOT_FOUND_BODY);

    const { next } = request.query as { next?: string };

    return sendPage(reply, 200, (nonce) => trustPage(nonce, safeTrustNext(next), Boolean(options.roadScreen)));
  });

  // jsQR for the trust page's scanner, at the bare Duck DNS name only. The file is read once.
  app.get(JSQR_PATH, async (request, reply) => {
    if (!options.jsqrFile || !(await bareDomainFor(request.headers.host))) {
      return reply.status(404).send(NOT_FOUND_BODY);
    }

    jsqr ??= readFile(options.jsqrFile, 'utf8');

    try {
      const source = await jsqr;

      return reply
        .header('cache-control', `public, max-age=${JSQR_MAX_AGE_SECONDS}`)
        .header('x-content-type-options', 'nosniff')
        .type('text/javascript; charset=utf-8')
        .send(source);
    } catch (err) {
      jsqr = null;
      request.log.error(
        { err },
        'public apps door: jsQR could not be read; the scanner works only with a native reader',
      );
      return reply.status(404).send(NOT_FOUND_BODY);
    }
  });

  // Redeem a one-time code for this device's key, with the same rules as the admin page.
  // Making codes stays on the admin page.
  app.post(ENROLL_PATH, async (request, reply) => {
    if (!(await bareDomainFor(request.headers.host))) return reply.status(404).send(NOT_FOUND_BODY);

    const result = await redeemEnrollCode({ trustedDevicesDb, enrollCodesDb: options.enrollCodesDb }, request.body);

    reply.header('cache-control', 'no-store');

    if (!result.ok) {
      const refusal = ENROLL_REFUSALS[result.reason];
      return reply.status(refusal.status).send({ reason: result.reason, message: refusal.message });
    }

    return reply.status(201).send({ ok: true });
  });

  // A trusted device asks for a code for one app name. The request is signed by the device
  // key, as on the road screen, and works once. A refusal names its reason, so the check page
  // can send an unknown key to the trust page and tell a wrong clock apart.
  app.post(CODE_PATH, async (request, reply) => {
    const domain = await bareDomainFor(request.headers.host);

    if (!domain) return reply.status(404).send(NOT_FOUND_BODY);

    const verified = await verifySignedDeviceRequest(request, trustedDevicesDb, nonces);

    if (!verified.ok) return reply.status(401).send({ reason: verified.reason });

    const { host, next } = (request.body ?? {}) as { host?: unknown; next?: unknown };
    const appHost = typeof host === 'string' ? _hostOnly(host) : '';

    if (appHost !== host || !(await appFor(appHost, domain, request.log))) {
      return reply.status(400).send({ error: 'Not an app you can open here' });
    }

    const code = codes.issue({ deviceId: verified.device.id, host: appHost });
    await trustedDevicesDb.recordSeen(verified.device.id, request.ip);

    const query = new URLSearchParams({ code, next: _safeNext(next) });

    return { url: `${_doorOrigin(appHost, outsidePort)}${CALLBACK_PATH}?${query}` };
  });

  // The browser comes back with the code. The door swaps it for a cookie for this app name.
  app.get(CALLBACK_PATH, async (request, reply) => {
    const domain = await getPublicAppDomain();
    const host = _hostOnly(request.headers.host);

    if (!domain || !(await appFor(host, domain, request.log))) return reply.status(404).send(NOT_FOUND_BODY);

    const { code, next } = request.query as { code?: string; next?: string };
    const entry = typeof code === 'string' ? codes.take(code) : undefined;

    if (!entry || entry.host !== host) return sendPage(reply, 403, CODE_GONE_PAGE);

    if (!(await trustedDevicesDb.isActive(entry.deviceId))) return sendPage(reply, 403, DEVICE_REVOKED_PAGE);

    const value = signDoorCookie(cookieKey, {
      deviceId: entry.deviceId,
      host,
      expiresAt: Date.now() + COOKIE_MAX_AGE_SECONDS * 1000,
    });

    return reply
      .header('set-cookie', doorSetCookie(value))
      .header('cache-control', 'no-store')
      .header('referrer-policy', 'no-referrer')
      .redirect(_safeNext(next));
  });

  // The road screen and its signed calls, at the bare Duck DNS name in the easy mode only.
  // Every other name gets 404 here. The road screen talks only to this name, so no CORS.
  const road = options.roadScreen;

  if (road) {
    app.register(async function roadScreenPlugin(scope) {
      scope.addHook('onRequest', async (request, reply) => {
        if (!(await bareDomainFor(request.headers.host))) return reply.status(404).send(NOT_FOUND_BODY);
      });

      await registerRoadScreen(scope, { staticDir: road.staticDir });
      await registerAppsDoorDeviceRpc(scope, {
        trustedDevicesDb,
        identityService: road.identityService,
        trustStoreDb: road.trustStoreDb,
        servicesDb,
        appOrigin: (host) => _doorOrigin(host, outsidePort),
        getAdminOrigin: road.getAdminOrigin,
      });
    });
  }

  return app;
}

// Implementation details exposed for unit testing
export const _test = {
  doorOrigin: _doorOrigin,
  hostOnly: _hostOnly,
  hostMatchesServername: _hostMatchesServername,
  safeNext: _safeNext,
  isPageVisit: _isPageVisit,
};
