import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { randomBytes } from 'node:crypto';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { type EnrollCodesDb, hashEnrollCode } from '../db/enroll-codes-db.js';
import { NICKNAME_MAX_LEN, redeemEnrollCode, type EnrollRefusal } from './enroll.js';
import { authenticatePasswordSession } from '../auth/middleware.js';

// A code lives long enough to walk to the new phone, and short enough that a
// leaked code is useless within minutes.
const ENROLL_CODE_TTL_MS = 10 * 60 * 1000;
// 9 random bytes is about 72 bits, 12 characters in base64url.
const ENROLL_CODE_BYTES = 9;

// The answers on the admin door for each refusal.
const ENROLL_REFUSALS: Record<EnrollRefusal, { status: number; error: string }> = {
  'missing-code': { status: 400, error: 'code is required' },
  'bad-nickname': { status: 400, error: `Nickname is required (max ${NICKNAME_MAX_LEN} chars)` },
  'missing-key': { status: 400, error: 'publicKeyJwk is required' },
  'key-not-json': { status: 400, error: 'publicKeyJwk is not valid JSON' },
  'key-not-p256': { status: 400, error: 'publicKeyJwk must be a P-256 EC JWK' },
  'already-enrolled': { status: 409, error: 'This device is already enrolled' },
  'code-refused': { status: 403, error: 'Invalid or expired enrollment code' },
};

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
export async function registerDevicesRoutes(app: FastifyInstance, options: DevicesRoutesOptions): Promise<void> {
  const { trustedDevicesDb, enrollCodesDb } = options;

  /**
   * Only a password session may manage devices. A device session cannot, so a lost
   * phone cannot enroll another or remove yours. Returns true if the request may go on.
   */
  async function requireAdmin(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
    if (!authenticatePasswordSession(app, request)) {
      reply.status(401).send({ error: 'Admin session required' });
      return false;
    }

    return true;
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
    const result = await redeemEnrollCode({ trustedDevicesDb, enrollCodesDb }, request.body);

    if (!result.ok)
      return reply.status(ENROLL_REFUSALS[result.reason].status).send({ error: ENROLL_REFUSALS[result.reason].error });

    const { device } = result;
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
