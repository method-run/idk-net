// Redeem a one-time enrollment code for a new device key. The admin door and the public
// apps door's trust page both use it, so a device is trusted by one set of rules.
import type { TrustedDevice, TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { type EnrollCodesDb, hashEnrollCode } from '../db/enroll-codes-db.js';

export const NICKNAME_MAX_LEN = 64;

/** Why a redeem was refused. code-refused: the code is unknown, used, or ran out. */
export type EnrollRefusal =
  | 'missing-code'
  | 'bad-nickname'
  | 'missing-key'
  | 'key-not-json'
  | 'key-not-p256'
  | 'already-enrolled'
  | 'code-refused';

export type RedeemResult = { ok: true; device: TrustedDevice } | { ok: false; reason: EnrollRefusal };

/**
 * Tell why a public key is not a P-256 JWK, or null when it is one.
 *
 * @complexity O(n) where n is the length of the key
 */
function _keyProblem(publicKeyJwk: string): EnrollRefusal | null {
  try {
    const parsed = JSON.parse(publicKeyJwk) as { kty?: string; crv?: string };

    return parsed.kty === 'EC' && parsed.crv === 'P-256' ? null : 'key-not-p256';
  } catch {
    return 'key-not-json';
  }
}

/**
 * Redeem a one-time enrollment code for a new device key. The code is the permission,
 * because only you make one, on the admin door. A key that is already enrolled does not use
 * up the code. Used by `/identity/enroll` and by the public apps door's trust page.
 *
 * @complexity O(1) plus two table reads and one write
 */
export async function redeemEnrollCode(
  deps: { trustedDevicesDb: Pick<TrustedDevicesDb, 'findActiveByPublicKey' | 'enroll'>; enrollCodesDb: EnrollCodesDb },
  rawBody: unknown,
): Promise<RedeemResult> {
  const body = (rawBody ?? {}) as { code?: unknown; nickname?: unknown; publicKeyJwk?: unknown };
  const code = typeof body.code === 'string' ? body.code.trim() : '';
  const nickname = typeof body.nickname === 'string' ? body.nickname.trim() : '';
  const publicKeyJwk = typeof body.publicKeyJwk === 'string' ? body.publicKeyJwk.trim() : '';

  if (!code) return { ok: false, reason: 'missing-code' };

  if (!nickname || nickname.length > NICKNAME_MAX_LEN) return { ok: false, reason: 'bad-nickname' };

  if (!publicKeyJwk) return { ok: false, reason: 'missing-key' };

  const keyProblem = _keyProblem(publicKeyJwk);

  if (keyProblem) return { ok: false, reason: keyProblem };

  if (await deps.trustedDevicesDb.findActiveByPublicKey(publicKeyJwk)) return { ok: false, reason: 'already-enrolled' };

  if (!(await deps.enrollCodesDb.consume(hashEnrollCode(code), new Date())))
    return { ok: false, reason: 'code-refused' };

  return { ok: true, device: await deps.trustedDevicesDb.enroll({ nickname, publicKeyJwk }) };
}
