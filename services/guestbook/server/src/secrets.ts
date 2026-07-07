// Boot-time JWT secret guard.
//
// The guestbook verifies the SAME idk_session owner cookies the gateway issues
// (routes.ts falls back to cookie auth for the local owner), so it must share the
// gateway's JWT secret — and a missing/known-default/too-short one lets anyone forge
// an owner session, exactly the takeover the gateway now fails closed on. Kept local
// (not imported from the gateway) to preserve the gateway/guestbook boundary.

// Must reject every value usable as the SHARED IDK_JWT_SECRET — see
// gateway/server/src/secrets.ts KNOWN_DEFAULTS. Kept as a separate copy (to preserve
// the deployable boundary), but the JWT-relevant entries MUST mirror the gateway's:
// a shared default the gateway rejects would still forge owner sessions here. The
// test 'rejects the JWT defaults the gateway also ships' locks the current set in.
const KNOWN_DEFAULTS = new Set([
  'change-me-in-production-minimum-32-chars',
  'change-me-in-production-minimum-32-chars!!',
  'change-me-to-something-random-and-long',
]);

const MIN_SECRET_LENGTH = 32;
const DEV_FALLBACK = 'dev-insecure-guestbook-secret-not-for-production';

/**
 * Validate the shared JWT secret at boot, or throw with guidance. In dev
 * (IDK_DEV=1 / NODE_ENV) a fixed insecure value is tolerated so local runs stay
 * zero-config. Used by the guestbook entry point.
 *
 * @complexity O(1)
 */
export function resolveJwtSecret(value: string | undefined, env: NodeJS.ProcessEnv = process.env): string {
  const isDev = env.IDK_DEV === '1' || env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
  const secret = value?.trim();

  if (isDev) return secret || DEV_FALLBACK;

  if (!secret || KNOWN_DEFAULTS.has(secret) || secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      'JWT_SECRET is missing, a well-known default, or shorter than 32 characters. The ' +
        'guestbook verifies owner session cookies, so a weak secret lets anyone forge one. ' +
        'Set a strong IDK_JWT_SECRET (the same value as the gateway) — generate with ' +
        '`openssl rand -hex 32`. (Set IDK_DEV=1 for local development only.)',
    );
  }

  return secret;
}

export const _test = { KNOWN_DEFAULTS, MIN_SECRET_LENGTH };
