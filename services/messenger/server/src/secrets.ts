// Boot check for the shared session secret.
//
// The messenger checks the same idk_session owner cookies that the gateway issues, so it
// uses the gateway's JWT secret. A missing, well-known, or short secret lets anyone forge
// an owner session. So the messenger refuses to start with one, as the gateway does.
// This is a copy, not an import, so the messenger stays a separate deployable.

// Every value that the gateway rejects as the shared IDK_JWT_SECRET must be here too.
// See KNOWN_DEFAULTS in gateway/server/src/secrets.ts. A test locks in the current set.
const KNOWN_DEFAULTS = new Set([
  'change-me-in-production-minimum-32-chars',
  'change-me-in-production-minimum-32-chars!!',
  'change-me-to-something-random-and-long',
]);

const MIN_SECRET_LENGTH = 32;
const DEV_FALLBACK = 'dev-insecure-messenger-secret-not-for-production';

/**
 * Check the shared JWT secret at boot, or throw with steps to fix it.
 * In development (IDK_DEV=1 or NODE_ENV) a fixed insecure value is allowed, so a local run needs no setup.
 * Used by the messenger entry point.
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
        'messenger checks owner session cookies, so a weak secret lets anyone forge one. ' +
        'Set a strong IDK_JWT_SECRET (the same value as the gateway). Make one with ' +
        '`openssl rand -hex 32`. (Set IDK_DEV=1 for local development only.)',
    );
  }

  return secret;
}

export const _test = { KNOWN_DEFAULTS, MIN_SECRET_LENGTH };
