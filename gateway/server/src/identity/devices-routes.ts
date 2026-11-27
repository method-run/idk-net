import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { type EnrollCodesDb, hashEnrollCode } from '../db/enroll-codes-db.js';
import { SESSION_COOKIE } from '../constants.js';

const NICKNAME_MAX_LEN = 64;
// A code lives long enough to walk to the new phone, and short enough that a
// leaked code is useless within minutes.
const ENROLL_CODE_TTL_MS = 10 * 60 * 1000;
// 9 random bytes is about 72 bits, 12 characters in base64url.
const ENROLL_CODE_BYTES = 9;

interface DevicesRoutesOptions {
  trustedDevicesDb: TrustedDevicesDb;
  /** Store for the one-time enrollment codes you issue. */
  enrollCodesDb: EnrollCodesDb;
}

/**
 * Register the device enrollment and management routes on the admin door. You make
 * a one-time code with your password session, and the new phone redeems it with its
 * key. The code is the proof, because only you can make one. After that, the phone's
 * key works from anywhere through device RPC on the peer door.
 *
 * @complexity O(1) per route registration
 */
export async function registerDevicesRoutes(
  app: FastifyInstance,
  options: DevicesRoutesOptions,
): Promise<void> {
  const { trustedDevicesDb, enrollCodesDb } = options;

  /**
   * Only a password session may manage devices. A device session cannot, so a lost
   * phone cannot enroll another or remove yours. Returns true if the request may go on.
   */
  async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    const cookie = request.cookies[SESSION_COOKIE];

    try {
      const decoded = cookie ? app.jwt.verify<{ scope?: string }>(cookie) : null;

      if (!decoded || decoded.scope === 'device') {
        reply.status(401).send({ error: 'Admin session required' });
        return false;
      }
    } catch {
      reply.status(401).send({ error: 'Admin session required' });
      return false;
    }

    return true;
  }

  /** Check that a public key is a P-256 JWK, and say why not. */
  function checkP256Jwk(publicKeyJwk: string): string | null {
    try {
      const parsed = JSON.parse(publicKeyJwk) as { kty?: string; crv?: string };

      if (parsed.kty !== 'EC' || parsed.crv !== 'P-256') {
        return 'publicKeyJwk must be a P-256 EC JWK';
      }
    } catch {
      return 'publicKeyJwk is not valid JSON';
    }

    return null;
  }

  // Make a one-time enrollment code. The code itself is returned once, for you to
  // show the new phone as text or a QR code. Only its hash is stored.
  app.post('/identity/enroll-codes', async (request, reply) => {

    if (!(await requireAdmin(request, reply))) return reply;

    const code = randomBytes(ENROLL_CODE_BYTES).toString('base64url');
    const expiresAt = new Date(Date.now() + ENROLL_CODE_TTL_MS);
    await enrollCodesDb.create({ codeHash: hashEnrollCode(code), expiresAt });

    return reply.status(201).send({ code, expiresAt });
  });

  // Redeem a code to enroll a device. The new phone has no session. The code is the
  // permission, because you made it on the admin door.
  app.post('/identity/enroll', async (request, reply) => {
    const body = (request.body ?? {}) as { code?: string; nickname?: string; publicKeyJwk?: string };
    const code = body.code?.trim();
    const nickname = body.nickname?.trim();
    const publicKeyJwk = body.publicKeyJwk?.trim();

    if (!code) return reply.status(400).send({ error: 'code is required' });

    if (!nickname || nickname.length > NICKNAME_MAX_LEN) {
      return reply.status(400).send({ error: `Nickname is required (max ${NICKNAME_MAX_LEN} chars)` });
    }

    if (!publicKeyJwk) return reply.status(400).send({ error: 'publicKeyJwk is required' });

    const keyProblem = checkP256Jwk(publicKeyJwk);

    if (keyProblem) return reply.status(400).send({ error: keyProblem });

    // Already enrolled? Do not use up the code, so you can still use it for the right phone.
    const existing = await trustedDevicesDb.findActiveByPublicKey(publicKeyJwk);

    if (existing) return reply.status(409).send({ error: 'This device is already enrolled' });

    // Use up the code. A bad, expired, or used code is refused with 403.
    const consumed = await enrollCodesDb.consume(hashEnrollCode(code), new Date());

    if (!consumed) return reply.status(403).send({ error: 'Invalid or expired enrollment code' });

    const device = await trustedDevicesDb.enroll({ nickname, publicKeyJwk });
    return reply.status(201).send({ id: device.id, nickname: device.nickname, enrolledAt: device.enrolledAt });
  });

  app.get('/identity/devices', async (request, reply) => {

    if (!(await requireAdmin(request, reply))) return reply;

    const all = await trustedDevicesDb.list();
    // The list leaves out the raw key. You do not need it, and fewer copies is better.
    return all.map((d) => ({
      id: d.id,
      nickname: d.nickname,
      status: d.status,
      enrolledAt: d.enrolledAt,
      lastSeenAt: d.lastSeenAt,
      lastSeenIp: d.lastSeenIp,
    }));
  });

  app.post('/identity/devices/:id/revoke', async (request, reply) => {

    if (!(await requireAdmin(request, reply))) return reply;

    const { id } = request.params as { id: string };
    const ok = await trustedDevicesDb.revoke(id);

    if (!ok) return reply.status(404).send({ error: 'Device not found' });

    return { ok: true };
  });

  app.delete('/identity/devices/:id', async (request, reply) => {

    if (!(await requireAdmin(request, reply))) return reply;

    const { id } = request.params as { id: string };
    const ok = await trustedDevicesDb.remove(id);

    if (!ok) return reply.status(404).send({ error: 'Device not found' });

    return { ok: true };
  });
}
