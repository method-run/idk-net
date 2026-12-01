import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import type { IdentityService } from '../identity/service.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { ServicesDb } from '../db/services-db.js';
import { verifyDeviceSignature, isFreshTimestamp } from '../device-crypto/verify.js';
import { validateContactCard, type ContactCard } from '../crypto/contact-card.js';
import { SESSION_COOKIE } from '../constants.js';

const DEVICE_SIGNATURE_HEADER = 'x-device-signature';
const DEVICE_PUBLIC_KEY_HEADER = 'x-device-public-key';
const DEVICE_TIMESTAMP_HEADER = 'x-device-timestamp';

// Headers the app sends on a signed device request; echoed in the CORS preflight.
const DEVICE_CORS_ALLOW_HEADERS = [
  DEVICE_SIGNATURE_HEADER,
  DEVICE_PUBLIC_KEY_HEADER,
  DEVICE_TIMESTAMP_HEADER,
  'content-type',
].join(', ');

const SESSION_DEVICE_SCOPE_MAX_AGE_SECONDS = 7 * 24 * 60 * 60;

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

interface DeviceRpcOptions {
  trustedDevicesDb: TrustedDevicesDb;
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  /** The services table. The road screen lists the enabled rows. */
  servicesDb: ServicesDb;
}

/**
 * Register the /device-rpc/* routes on the peer door. A trusted device signs each
 * request with its key, and the node checks the signature before it does anything.
 * Only the road actions are here: sign in, list services, invite a friend, update
 * the node address, and sign out.
 *
 * @complexity O(1) per route registration
 */
export async function registerDeviceRpcRoutes(
  app: FastifyInstance,
  options: DeviceRpcOptions,
): Promise<void> {
  const { trustedDevicesDb, identityService, trustStoreDb, servicesDb } = options;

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

  app.post('/device-rpc/login', async (request, reply) => {
    const verified = await verifyAndLookup(request, trustedDevicesDb);

    if (!verified.ok) {
      return reply.status(401).send({ error: verified.reason });
    }

    // A 'device' scope session. It carries the device row id, so logs and any
    // later per-device limits can tell which device acted.
    const token = app.jwt.sign(
      { username: 'owner', scope: 'device', deviceId: verified.device.id },
      { expiresIn: `${SESSION_DEVICE_SCOPE_MAX_AGE_SECONDS}s` },
    );

    reply.setCookie(SESSION_COOKIE, token, {
      ...DEVICE_COOKIE_OPTIONS,
      maxAge: SESSION_DEVICE_SCOPE_MAX_AGE_SECONDS,
    });

    await trustedDevicesDb.recordSeen(verified.device.id, request.ip);

    return {
      ok: true,
      device: { id: verified.device.id, nickname: verified.device.nickname },
      node: { nickname: await readNodeNickname(identityService) },
    };
  });

  // Sign out: clear the device session cookie. Needs no signature, because an
  // unsigned sign-out can only end a session, not start one.
  app.post('/device-rpc/logout', async (_request, reply) => {
    reply.clearCookie(SESSION_COOKIE, DEVICE_COOKIE_OPTIONS);
    return { ok: true };
  });

  // Every action route below needs a freshly signed request. The signature
  // proves the call comes from the enrolled device, and that this exact request
  // is not a replay, because the time and the body hash are in the signed string.
  app.addHook('preHandler', async (request, reply) => {

    if (
      request.method === 'OPTIONS'
      || request.url === '/device-rpc/login'
      || request.url === '/device-rpc/logout'
      || !request.url.startsWith('/device-rpc/')
    ) {
      return;
    }

    const verified = await verifyAndLookup(request, trustedDevicesDb);

    if (!verified.ok) {
      return reply.status(401).send({ error: verified.reason });
    }

    request.verifiedDevice = { id: verified.device.id, nickname: verified.device.nickname };
    await trustedDevicesDb.recordSeen(verified.device.id, request.ip);
  });

  // Action: list the enabled services, so the road screen can show an "Open"
  // button for each. A path service is reachable at /<name>/ on this same door,
  // where the device cookie signs the request in. A dedicated-port service has
  // no path here, so the screen shows its name only.
  app.get('/device-rpc/services', async () => {
    const enabled = await servicesDb.listEnabled();

    return {
      services: enabled.map((s) => ({ name: s.name, path: s.exposure === 'path' ? `/${s.name}/` : null })),
    };
  });

  // Action: invite a friend's node as a peer. The body is the friend's contact
  // card and an optional note, the same shape as POST /peers on the admin door.
  app.post('/device-rpc/peer-invite', async (request, reply) => {
    const { contactCard, note } = (request.body ?? {}) as { contactCard?: unknown; note?: string };
    const errors = validateContactCard(contactCard);

    if (errors.length > 0) {
      return reply.status(400).send({ error: 'Invalid contact card', details: errors });
    }

    const card = contactCard as ContactCard;
    const existing = await trustStoreDb.getPeerByPublicKey(card.public_key);

    if (existing) {
      return reply.status(409).send({ error: 'Peer with this public key already exists' });
    }

    // The same minimal addPeer flow as POST /peers. The surface stays narrow on
    // purpose, because a device session can do less than you can.
    const peer = await trustStoreDb.addPeer({
      nickname: card.nickname,
      publicKey: card.public_key,
      hashDomain: card.hash_domain,
      endpoints: card.endpoints,
      tlsFingerprint: card.tls_fingerprint ?? null,
      tlsCaCertPem: card.tls_ca ?? null,
      status: 'invited',
      notes: note ?? null,
    });

    return reply.status(201).send(peer);
  });

  // Action: tell the node its new public address, after an email or webhook says
  // the home IP changed. Body: { nodeUrl: string }.
  app.put('/device-rpc/public-ip', async (request, reply) => {
    const { nodeUrl } = (request.body ?? {}) as { nodeUrl?: string };

    if (!nodeUrl?.trim()) {
      return reply.status(400).send({ error: 'nodeUrl is required' });
    }

    try {
      const url = new URL(nodeUrl);

      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        return reply.status(400).send({ error: 'nodeUrl must use http or https' });
      }
    } catch {
      return reply.status(400).send({ error: 'Invalid URL' });
    }

    await identityService.updateNodeUrl(nodeUrl.trim());

    return { ok: true, nodeUrl: nodeUrl.trim() };
  });
}

/**
 * Read the device signature headers, check them against the stored key, and
 * return the matched device. Shared by login, which starts the session, and
 * by the action routes, which check every call.
 *
 * @complexity O(1) plus one DB lookup
 */
async function verifyAndLookup(
  request: FastifyRequest,
  trustedDevicesDb: TrustedDevicesDb,
): Promise<{ ok: true; device: { id: string; nickname: string } } | { ok: false; reason: string }> {
  const signatureHex = pickHeader(request, DEVICE_SIGNATURE_HEADER);
  const publicKeyJwk = pickHeader(request, DEVICE_PUBLIC_KEY_HEADER);
  const tsRaw = pickHeader(request, DEVICE_TIMESTAMP_HEADER);

  if (!signatureHex || !publicKeyJwk || !tsRaw) {
    return { ok: false, reason: 'missing device signature headers' };
  }

  const ts = parseInt(tsRaw, 10);

  if (Number.isNaN(ts) || !isFreshTimestamp(ts)) {
    return { ok: false, reason: 'stale or invalid timestamp' };
  }

  const device = await trustedDevicesDb.findActiveByPublicKey(publicKeyJwk);

  if (!device) {
    return { ok: false, reason: 'device not enrolled' };
  }

  const bodyString = bodyToCanonicalString(request);
  const result = verifyDeviceSignature({
    publicKeyJwk: device.publicKeyJwk,
    method: request.method,
    // The raw URL the app targeted, with its query string. The app signs the
    // exact URL it calls, so matching that is what makes the check round-trip.
    path: request.url,
    ts,
    body: bodyString,
    signatureHex,
  });

  if (!result.ok) {
    return { ok: false, reason: 'bad signature' };
  }

  return { ok: true, device: { id: device.id, nickname: device.nickname } };
}

function pickHeader(request: FastifyRequest, name: string): string | null {
  const v = request.headers[name];

  if (typeof v === 'string') return v;

  if (Array.isArray(v) && typeof v[0] === 'string') return v[0];

  return null;
}

function bodyToCanonicalString(request: FastifyRequest): string | null {

  if (request.body === undefined || request.body === null) return null;

  if (typeof request.body === 'string') return request.body;

  // Fastify parses JSON bodies into objects. The app signs exactly what it
  // posts, as JSON.stringify output, so re-stringifying round-trips.
  return JSON.stringify(request.body);
}

/** The header names, shared with the tests. */
/**
 * The node's name, for the road screen heading. Away from home the app can not reach
 * the install address, so the sign-in reply is where it learns the name. A failed
 * read gives null, because the name must never block a sign-in.
 *
 * @complexity O(1) (one identity read)
 */
async function readNodeNickname(identityService: IdentityService): Promise<string | null> {
  try {
    return (await identityService.getIdentity())?.nickname ?? null;
  } catch {
    return null;
  }
}

export const _test = { DEVICE_SIGNATURE_HEADER, DEVICE_PUBLIC_KEY_HEADER, DEVICE_TIMESTAMP_HEADER };
