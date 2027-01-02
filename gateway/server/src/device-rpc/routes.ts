import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { X509Certificate, randomBytes } from 'node:crypto';
import type { TLSSocket } from 'node:tls';
import type { DoorUse, TrustedDevicesDb } from '../db/trusted-devices-db.js';
import type { IdentityService } from '../identity/service.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { ServicesDb } from '../db/services-db.js';
import {
  DEVICE_NONCE_HEADER,
  DEVICE_PUBLIC_KEY_HEADER,
  DEVICE_REFUSAL_MESSAGES,
  DEVICE_SIGNATURE_HEADER,
  DEVICE_TIMESTAMP_HEADER,
  verifySignedDeviceRequest,
} from '../device-crypto/verify-request.js';
import { createNonceStore, type NonceStore } from '../device-crypto/nonce-store.js';
import { primaryEndpoint } from '../crypto/contact-card.js';
import { inviteFriend, retryFriend } from '../trust-store/invite.js';
import { cardDigest, sendCardNow } from '../identity/broadcast-card.js';
import { SESSION_COOKIE } from '../constants.js';
import { caFileIdentity, caFileName } from '../identity/ca-file-name.js';
import { serviceHostName } from '../proxy/idknet-host.js';

// Headers the app sends on a signed device request; echoed in the CORS preflight.
const DEVICE_CORS_ALLOW_HEADERS = [
  DEVICE_SIGNATURE_HEADER,
  DEVICE_PUBLIC_KEY_HEADER,
  DEVICE_TIMESTAMP_HEADER,
  DEVICE_NONCE_HEADER,
  'content-type',
].join(', ');

/** The signed call that lists your apps' public names, on the public apps door only. */
export const DEVICE_RPC_APPS_PATH = '/device-rpc/apps';

const SESSION_DEVICE_SCOPE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

// A link to open a service works for one visit, within a minute: long enough to open it,
// too short to be useful if it leaks.
const OPEN_LINK_TTL_MS = 60_000;
const OPEN_LINK_BYTES = 32;

// The page for a link that ran out, was used, or belongs to a removed device.
const OPEN_LINK_GONE_PAGE =
  '<!doctype html><meta name="viewport" content="width=device-width"><title>Link ran out</title>' +
  "<p>This link ran out. Go back to your node's app, and tap Open again.</p>";

// The device session cookie rides cross-site requests: the app at its install
// address talks to the node's public address. SameSite=None needs Secure.
const DEVICE_COOKIE_OPTIONS = {
  path: '/',
  httpOnly: true,
  sameSite: 'none' as const,
  secure: true,
};

/**
 * Augment Fastify's request with the verified device after the auth hook.
 */
declare module 'fastify' {
  interface FastifyRequest {
    verifiedDevice?: { id: string; nickname: string };
  }
}

interface DeviceRpcBaseOptions {
  trustedDevicesDb: TrustedDevicesDb;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  /** The services table. The road screen lists the enabled rows. */
  servicesDb: ServicesDb;
}

/** The friends' door: the road screen calls it from another site, and opens path services on it. */
export interface FriendsDoorRpcOptions extends DeviceRpcBaseOptions {
  /** The node's own hash, for the address of each app that has its own name. */
  ownHashDomain: string;
}

/** The public apps door at the bare Duck DNS name: the road screen is on the same site. */
export interface AppsDoorRpcOptions extends DeviceRpcBaseOptions {
  /** The https origin of an app's public name, with the router's outside port. */
  appOrigin: (host: string) => string;
  /** The admin page's origin at home, such as `https://alice-admin.duckdns.org`, or null. */
  getAdminOrigin: () => Promise<string | null>;
}

// The friends' door's routes that need no signature: sign-in checks its own, sign-out can
// only end a session, and the open link is a one-time secret.
const FRIENDS_DOOR_UNSIGNED_ROUTES: ReadonlySet<string> = new Set([
  '/device-rpc/login',
  '/device-rpc/logout',
  '/device-rpc/open',
]);

// The public apps door's only route with no signature check of the hook: sign-in checks its own.
const APPS_DOOR_UNSIGNED_ROUTES: ReadonlySet<string> = new Set(['/device-rpc/login']);

/**
 * The parts that both doors share: the signature check on every road route, and the
 * friends routes. Gives the store of used nonces, for the door's own sign-in.
 *
 * @complexity O(1) per route registration
 */
function _registerSharedRoutes(
  app: FastifyInstance,
  options: DeviceRpcBaseOptions,
  /** The door's routes that the hook does not check. */
  unsignedRoutes: ReadonlySet<string>,
): NonceStore {
  const { trustedDevicesDb, identityService, trustStoreDb } = options;

  // The nonces of the signed requests in the last window, so each request works once.
  const nonces = createNonceStore();

  // Every other road route needs a freshly signed request. The signature proves the call
  // comes from the enrolled device. The time and the nonce in the signed string make each
  // request work once, within five minutes. The check reads the route that matched, never
  // the raw address. The router decodes the path, so `/%64evice-rpc/peers` reaches the
  // peers route; a check on the raw address would skip it.
  app.addHook('preHandler', async (request, reply) => {
    const route = request.routeOptions.url;

    if (request.method === 'OPTIONS' || !route?.startsWith('/device-rpc/') || unsignedRoutes.has(route)) {
      return;
    }

    const verified = await verifySignedDeviceRequest(request, trustedDevicesDb, nonces);

    if (!verified.ok) {
      return reply.status(401).send({ error: DEVICE_REFUSAL_MESSAGES[verified.reason] });
    }

    request.verifiedDevice = { id: verified.device.id, nickname: verified.device.nickname };
    await trustedDevicesDb.recordSeen(verified.device.id, request.ip);
  });

  // Action: list your friends and the invites that wait, for the road screen's Friends page.
  // Blocked friends stay on the dashboard, and so do keys and addresses: the phone needs
  // only a name, a status, whether the friend has your latest card, and the time of the next try.
  app.get('/device-rpc/peers', async () => {
    const [peers, identity] = await Promise.all([trustStoreDb.listPeers(), identityService.getIdentity()]);
    const digest = identity ? cardDigest(identity.contactCard) : null;

    return {
      peers: peers
        .filter((p) => p.status !== 'blocked')
        .map((p) => ({
          id: p.id,
          nickname: p.nickname,
          status: p.status,
          cardUpToDate: digest !== null && p.cardConfirmedDigest === digest,
          nextAttemptAt: p.cardNextAttemptAt,
        })),
    };
  });

  // Action: send your card to one friend now, as Send card on the Peers page does. It only
  // gives the friend your current address and CA, so it is safe from the road.
  app.post('/device-rpc/peers/:id/send-card', async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await sendCardNow({ identityService, trustStoreDb, log: request.log }, id);

    return reply.status(result.statusCode).send(result.body);
  });

  // Action: send a waiting invite again now, as Retry on the Peers page does.
  app.post('/device-rpc/peers/:id/retry', async (request, reply) => {
    const { id } = request.params as { id: string };
    const result = await retryFriend({ identityService, trustStoreDb, log: request.log }, id);

    return reply.status(result.statusCode).send(result.body);
  });

  // Action: add a friend from their code. The body is the scanned or pasted code text and
  // an optional note, the same shape as POST /peers on the admin door.
  app.post('/device-rpc/peer-invite', async (request, reply) => {
    const { code, note } = (request.body ?? {}) as { code?: unknown; note?: string };

    // The same invite as the Peers page: your node contacts the friend's node.
    const result = await inviteFriend({ identityService, trustStoreDb, log: request.log }, code, note);

    return reply.status(result.statusCode).send(result.body);
  });

  return nonces;
}

/**
 * Sign a device in with its own signed request: record the visit on the public door, and
 * answer with the node's summary. Calls `onSignedIn` before the answer, for the door's own
 * step, such as the session cookie. Used by the sign-in route of each door.
 *
 * @complexity O(1) plus one signature check
 */
async function _signIn(
  request: FastifyRequest,
  reply: FastifyReply,
  options: DeviceRpcBaseOptions,
  nonces: NonceStore,
  onSignedIn: (deviceId: string) => void = () => {},
) {
  const { trustedDevicesDb, identityService } = options;
  const verified = await verifySignedDeviceRequest(request, trustedDevicesDb, nonces);

  if (!verified.ok) {
    return reply.status(401).send({ error: DEVICE_REFUSAL_MESSAGES[verified.reason] });
  }

  onSignedIn(verified.device.id);

  await trustedDevicesDb.recordSeen(verified.device.id, request.ip);
  await trustedDevicesDb.recordDoorUse(
    verified.device.id,
    'public',
    _doorUse(request, await identityService.getCustomCaCert()),
  );

  return {
    ok: true,
    device: { id: verified.device.id, nickname: verified.device.nickname },
    node: await readNodeSummary(identityService),
  };
}

/**
 * Register the road routes on the friends' door. A trusted device signs each request with
 * its key, and the node checks the signature before it does anything. Only the road actions
 * are here: sign in, list services, open a service, invite a friend, list friends, retry an
 * invite, send your card, get the CAs, and sign out. The road screen calls from another
 * site, so the door answers with CORS, and the session cookie lets the device open path
 * services on this door. The node keeps its own public address, so a device can not change it.
 *
 * @complexity O(1) per route registration
 */
export async function registerFriendsDoorDeviceRpc(
  app: FastifyInstance,
  options: FriendsDoorRpcOptions,
): Promise<void> {
  const { trustedDevicesDb, identityService, servicesDb, ownHashDomain } = options;
  const nonces = _registerSharedRoutes(app, options, FRIENDS_DOOR_UNSIGNED_ROUTES);

  // A device session: the cookie that lets this device open your services on this door.
  function setDeviceSession(reply: FastifyReply, deviceId: string): void {
    // A 'device' scope session. It carries the device row id, so the proxy can check that
    // the device is still enrolled, and logs can tell which device acted.
    const token = app.jwt.sign(
      { username: 'owner', scope: 'device', deviceId },
      { expiresIn: `${SESSION_DEVICE_SCOPE_MAX_AGE_SECONDS}s` },
    );

    reply.setCookie(SESSION_COOKIE, token, {
      ...DEVICE_COOKIE_OPTIONS,
      maxAge: SESSION_DEVICE_SCOPE_MAX_AGE_SECONDS,
    });
  }

  app.post('/device-rpc/login', async (request, reply) =>
    _signIn(request, reply, options, nonces, (deviceId) => setDeviceSession(reply, deviceId)),
  );

  // Links to open a service, by their random value. Each one is used once, and runs out.
  const openLinks = new Map<string, { deviceId: string; path: string; expiresAt: number }>();

  // CORS: the app calls device RPC cross-origin, from its install address to the
  // node's public address. CORS only unblocks the browser. The signed request is
  // the real check, and no other origin can forge a P-256 signature, so echoing
  // the caller's origin and allowing credentials (for the login cookie) is safe.
  app.addHook('onRequest', async (request, reply) => {
    const origin = request.headers.origin;

    if (origin) {
      reply.header('access-control-allow-origin', origin);
      reply.header('access-control-allow-credentials', 'true');
      reply.header('vary', 'Origin');
    }

    if (request.method === 'OPTIONS') {
      reply.header('access-control-allow-methods', 'GET, POST, PUT, OPTIONS');
      reply.header('access-control-allow-headers', DEVICE_CORS_ALLOW_HEADERS);
      return reply.status(204).send();
    }
  });

  // A matching route so preflight reaches the hook above instead of a 404.
  app.options('/device-rpc/*', async (_request, reply) => reply.status(204).send());

  // Open a service from a link that the road screen got with a signed request. This is a
  // normal page visit to this door, so the browser keeps the session cookie as this site's
  // own. iOS drops the cookie that the sign-in sets, because the app calls this door from
  // another site. The link works once, within a minute, and only for an enrolled device.
  app.get('/device-rpc/open', async (request, reply) => {
    const { link } = request.query as { link?: string };
    const entry = link ? openLinks.get(link) : undefined;

    if (link) openLinks.delete(link);

    if (!entry || entry.expiresAt <= Date.now() || !(await trustedDevicesDb.isActive(entry.deviceId))) {
      return reply.status(410).type('text/html').send(OPEN_LINK_GONE_PAGE);
    }

    setDeviceSession(reply, entry.deviceId);
    return reply.redirect(entry.path);
  });

  // Sign out: clear the device session cookie. Needs no signature, because an
  // unsigned sign-out can only end a session, not start one.
  app.post('/device-rpc/logout', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE, DEVICE_COOKIE_OPTIONS);
    return { ok: true };
  });

  // Action: list the enabled services, so the road screen can show an "Open"
  // button for each. A path service is reachable at /<name>/ on this same door,
  // where the device cookie signs the request in. An app with its own name gets
  // its address instead: the phone reaches it through the tunnel, and the app has
  // its own login. A dedicated-port service gets neither, so the screen shows its name only.
  app.get('/device-rpc/services', async () => {
    const enabled = await servicesDb.listEnabled();

    return {
      services: enabled.map((s) => ({
        name: s.name,
        path: s.exposure === 'path' ? `/${s.name}/` : null,
        address: s.exposure === 'host' ? `https://${serviceHostName(s.name, ownHashDomain)}/` : null,
      })),
    };
  });

  // Action: get a link that opens one of your services, for the road screen's Open button.
  // Only an enabled service's path is allowed, so the link can not send you to another site.
  app.post('/device-rpc/open-link', async (request, reply) => {
    const { path } = (request.body ?? {}) as { path?: unknown };
    const paths = (await servicesDb.listEnabled()).filter((s) => s.exposure === 'path').map((s) => `/${s.name}/`);

    if (typeof path !== 'string' || !paths.includes(path)) {
      return reply.status(400).send({ error: 'Not a service you can open here' });
    }

    const now = Date.now();

    for (const [value, entry] of openLinks) {
      if (entry.expiresAt <= now) openLinks.delete(value);
    }

    const link = randomBytes(OPEN_LINK_BYTES).toString('base64url');
    openLinks.set(link, { deviceId: request.verifiedDevice!.id, path, expiresAt: now + OPEN_LINK_TTL_MS });
    return { url: `/device-rpc/open?link=${link}` };
  });

  // Action: get your node's CAs, so a phone away from home, or one that does not trust the
  // admin door's new certificate yet, can install the new CA. The public door still accepts
  // the old CA during the overlap, so the phone reaches this with no warning. The CAs are
  // public, but only your trusted devices get them here, as with every road action.
  app.get('/device-rpc/ca', async () => {
    const [current, next, overlap, fileIdentity] = await Promise.all([
      identityService.getCustomCaCert(),
      identityService.getNextCaCert(),
      identityService.getCaOverlap(),
      caFileIdentity(identityService),
    ]);

    return {
      current,
      next,
      overlapEndsAt: overlap?.endsAt ?? null,
      // The phone saves the CA under this name, so its Downloads folder tells nodes apart.
      fileName: caFileName(fileIdentity, next ? 'new' : 'current'),
    };
  });
}

/**
 * Register the road routes on the public apps door, at the bare Duck DNS name. The road
 * screen there is on the same site, so there is no CORS and no session cookie, and every
 * route needs a signed request. It lists your apps by their public names, with the admin
 * page's address at home, instead of services.
 *
 * @complexity O(1) per route registration
 */
export async function registerAppsDoorDeviceRpc(app: FastifyInstance, options: AppsDoorRpcOptions): Promise<void> {
  const { servicesDb, appOrigin, getAdminOrigin } = options;
  const nonces = _registerSharedRoutes(app, options, APPS_DOOR_UNSIGNED_ROUTES);

  // The door has no path services, so the sign-in sets no cookie.
  app.post('/device-rpc/login', async (request, reply) => _signIn(request, reply, options, nonces));

  // Action: list your apps that have a public name, each with its address on this door, and
  // the admin page's address at home. Opening an app goes through the door's device check.
  app.get(DEVICE_RPC_APPS_PATH, async () => {
    const [enabled, adminOrigin] = await Promise.all([servicesDb.listEnabled(), getAdminOrigin()]);

    return {
      apps: enabled
        .filter((s) => s.exposure === 'host' && s.publicHost)
        .map((s) => ({ name: s.name, url: `${appOrigin(s.publicHost!)}/` })),
      adminPage: adminOrigin ? `${adminOrigin}/admin/` : null,
    };
  });
}

/**
 * The node's name, public address, and code text, for the road screen. Away from home
 * the app can not reach the install address, so the sign-in reply is where it learns
 * them. The public address keeps the phone's home address current, and the code text is
 * what the road screen shows as your QR code. A failed read gives nulls, because it must
 * never block a sign-in.
 *
 * @complexity O(1) (one identity read)
 */
async function readNodeSummary(
  identityService: IdentityService,
): Promise<{ nickname: string | null; publicAddress: string | null; codeText: string | null }> {
  try {
    const identity = await identityService.getIdentity();

    return {
      nickname: identity?.nickname ?? null,
      publicAddress: (identity && primaryEndpoint(identity.contactCard)) ?? null,
      codeText: identity?.codeText ?? null,
    };
  } catch {
    return { nickname: null, publicAddress: null, codeText: null };
  }
}

/**
 * Register the CA test on the admin door: a trusted device's app sends a signed request here,
 * at its own address. The node records that address. Over the personal CA, the admin door
 * sends only the current CA's chain, so the request arrives only when the device trusts the
 * current CA, and the node records the CA too. Over Let's Encrypt it proves nothing about the
 * CA. The route sends no CORS headers, so only the app at this door's own address can call it.
 *
 * @complexity O(1) per request, plus one signature check
 */
export async function registerCaCheckRoute(
  app: FastifyInstance,
  options: { trustedDevicesDb: TrustedDevicesDb; identityService: IdentityService },
): Promise<void> {
  const { trustedDevicesDb, identityService } = options;
  // This door's own store: the signed path names this route, so a request for one door
  // does not work on the other.
  const nonces = createNonceStore();

  app.post('/device-rpc/ca-check', async (request, reply) => {
    const verified = await verifySignedDeviceRequest(request, trustedDevicesDb, nonces);

    if (!verified.ok) return reply.status(401).send({ error: DEVICE_REFUSAL_MESSAGES[verified.reason] });

    const caCertPem = await identityService.getCustomCaCert();

    if (!caCertPem) return reply.status(404).send({ error: 'No personal CA on this node' });

    const use = _doorUse(request, caCertPem);
    await trustedDevicesDb.recordDoorUse(verified.device.id, 'admin', use);

    // Over Let's Encrypt, the request proves nothing about the personal CA.
    if (!use.letsEncrypt) {
      await trustedDevicesDb.recordCaConfirmed(verified.device.id, new X509Certificate(caCertPem).fingerprint256);
    }

    return { ok: true, letsEncrypt: use.letsEncrypt };
  });
}

/**
 * The address the device used on this door, and whether the door sent it Let's Encrypt:
 * the certificate the door sent is not signed by the personal CA. A door sends Let's
 * Encrypt only for a Duck DNS name in the easy mode, and the personal CA for every other
 * name and for an IP address. Without TLS, as in tests, the answer is the personal CA.
 *
 * @complexity O(1) (one signature check)
 */
function _doorUse(request: FastifyRequest, caCertPem: string | null): DoorUse {
  const sent = (request.raw.socket as Partial<TLSSocket>).getX509Certificate?.();
  const letsEncrypt = Boolean(sent && caCertPem && !sent.checkIssued(new X509Certificate(caCertPem)));

  return { name: request.hostname, letsEncrypt };
}

export const _test = {
  DEVICE_SIGNATURE_HEADER,
  DEVICE_PUBLIC_KEY_HEADER,
  DEVICE_TIMESTAMP_HEADER,
  DEVICE_NONCE_HEADER,
  doorUse: _doorUse,
};
