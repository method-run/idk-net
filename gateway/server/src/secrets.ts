// Boot-time secret validation.
//
// The gateway signs admin session JWTs and derives its at-rest encryption key
// from operator-supplied secrets. Running with a missing, well-known-default, or
// too-short secret is a remote admin-takeover: anyone can forge an `owner`
// session cookie. This module fails the node closed at boot rather than starting
// silently exploitable. See docs/reviews/2026-07-02-01-review-synthesis.md (A1).

// Values that have shipped in .env.example / docker-compose / code defaults over
// time. Present here so a node refuses to boot if any is still in place.
const KNOWN_DEFAULTS = new Set([
  'change-me-in-production-minimum-32-chars',
  'change-me-in-production-minimum-32-chars!!',
  'change-me-to-something-random-and-long',
  'another-random-secret-at-least-32-chars',
]);

// HS256 keys below this are brute-forceable; 32 bytes matches the "openssl rand
// -hex 32" guidance we point operators to.
const MIN_SECRET_LENGTH = 32;

/** Fixed, obviously-insecure secret used only when isDev is set and none supplied. */
const DEV_SECRET_PREFIX = 'dev-insecure-do-not-use-in-production-';

export interface ResolveSecretOptions {
  /** In dev, a missing/weak secret is tolerated (with a fixed dev value) instead of throwing. */
  isDev: boolean;
}

/**
 * Validate an operator-supplied secret at boot, or throw with actionable guidance.
 * Rejects missing / known-default / too-short values in production; in dev it
 * falls back to a fixed insecure value so local runs stay zero-config.
 * Used by the gateway entry point for JWT_SECRET and ENCRYPTION_SECRET.
 *
 * @complexity O(1)
 */
export function resolveSecret(
  name: string,
  value: string | undefined,
  options: ResolveSecretOptions,
): string {
  const trimmed = value?.trim();

  if (!trimmed) {
    if (options.isDev) return `${DEV_SECRET_PREFIX}${name}`;

    throw new Error(
      `${name} is not set. The gateway will not start without it because a missing ` +
        `secret lets anyone forge an admin session. Generate one with \`openssl rand ` +
        `-hex 32\` and set it in your .env. (For local development only, set IDK_DEV=1.)`,
    );
  }

  if (KNOWN_DEFAULTS.has(trimmed)) {
    if (options.isDev) return trimmed;

    throw new Error(
      `${name} is set to a well-known default value — anyone can forge an admin ` +
        `session with it. Replace it with a strong random value: \`openssl rand -hex 32\`.`,
    );
  }

  if (trimmed.length < MIN_SECRET_LENGTH) {
    if (options.isDev) return trimmed;

    throw new Error(
      `${name} must be at least ${MIN_SECRET_LENGTH} characters (it is ${trimmed.length}). ` +
        `Generate one with \`openssl rand -hex 32\`.`,
    );
  }

  return trimmed;
}

/**
 * Whether the process is running in a development/test context, where the strict
 * secret requirement is relaxed. Driven by IDK_DEV=1 or NODE_ENV.
 * Used by the entry point to decide how to treat weak/missing secrets.
 *
 * @complexity O(1)
 */
export function isDevEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.IDK_DEV === '1' || env.NODE_ENV === 'development' || env.NODE_ENV === 'test';
}

// Exposed for tests that need to assert the exact rejection set / bounds.
export const _test = { KNOWN_DEFAULTS, MIN_SECRET_LENGTH };
