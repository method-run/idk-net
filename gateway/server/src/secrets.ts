// Boot-time secret validation + generation.
//
// The gateway signs admin session JWTs and derives its at-rest encryption key
// from two secrets. Running with a missing, well-known-default, or too-short
// secret is a remote admin-takeover: anyone can forge an `owner` session cookie.
// This module (a) fails the node closed at boot rather than starting silently
// exploitable, and (b) when NO secret is supplied via env, generates and persists
// two INDEPENDENT strong secrets. The session-signing secret and the at-rest
// encryption secret are deliberately separate: a session-layer compromise must not
// be able to decrypt the node's private keys.
//
// NOTE on deployment: the standard docker-compose flow provides IDK_JWT_SECRET
// (the compose file requires it, since the guestbook container must share the same
// value), so the generation branch is a fallback for non-compose / single-process
// runs. Fully zero-config `docker compose up` needs a one-shot secrets-init step
// that both containers read — see docs/reviews/2026-07-02-02-cleanup-plan.md (A1).
// See docs/reviews/2026-07-02-01-review-synthesis.md (A1).

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, chmodSync } from 'node:fs';
import { dirname } from 'node:path';

// Values that have shipped in .env.example / docker-compose / code defaults over
// time. Present here so a node refuses to boot if any is still in place.
//
// INVARIANT: every value usable as IDK_JWT_SECRET must ALSO be rejected by the
// guestbook (services/guestbook/server/src/secrets.ts) — it verifies the same owner
// session cookies, so a shared JWT default it fails to reject is a forgeable session
// there. The two lists stay separate (independent deployables), but their
// JWT-relevant entries must mirror; the guestbook has a test locking in the default.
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

/** Default database passwords the node refuses to run with outside dev. */
const KNOWN_DB_DEFAULTS = new Set(['idk', 'postgres', 'password', '']);

/**
 * Refuse to start with a default database password outside dev.
 * A container on the same Docker network could otherwise open the database with
 * `idk:idk` and write the friends list directly. Called at boot for DATABASE_URL.
 *
 * @complexity O(1)
 */
export function assertDbPasswordNotDefault(databaseUrl: string, isDev: boolean): void {
  if (isDev) return;

  let password: string;

  try {
    password = new URL(databaseUrl).password;
  } catch {
    return; // Not a URL. The database client reports the real connection error.
  }

  if (KNOWN_DB_DEFAULTS.has(password)) {
    throw new Error(
      'DATABASE_URL uses an insecure default database password. A container on the same ' +
        'network could open the database and write the friends list directly. Set a strong ' +
        'password (IDK_GATEWAY_DB_PASSWORD, for example `openssl rand -hex 32`) and change it in the database.',
    );
  }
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

/** The two independent secrets the gateway runs on. */
export interface ResolvedSecrets {
  /** Signs admin session JWTs. */
  jwt: string;
  /** Derives the AES key protecting private keys / tokens at rest. */
  encryption: string;
}

/**
 * Filesystem seam so the resolution logic can be unit-tested without touching
 * real files. Defaults to node:fs.
 */
export interface SecretStore {
  exists(path: string): boolean;
  read(path: string): string;
  write(path: string, contents: string): void;
}

const nodeFsStore: SecretStore = {
  exists: (p) => existsSync(p),
  read: (p) => readFileSync(p, 'utf-8'),
  write: (p, contents) => {
    mkdirSync(dirname(p), { recursive: true, mode: 0o700 });
    // 0600 — the file holds live secrets; only the owner should read it. chmod
    // explicitly: writeFileSync's `mode` only applies when it CREATES the file, so a
    // pre-existing file with looser permissions wouldn't otherwise be tightened.
    writeFileSync(p, contents, { mode: 0o600 });
    chmodSync(p, 0o600);
  },
};

// 32 random bytes as hex → 64 chars, comfortably past MIN_SECRET_LENGTH.
function generateStrongSecret(): string {
  return randomBytes(32).toString('hex');
}

export interface LoadSecretsOptions {
  isDev: boolean;
  /** Where generated secrets are persisted across restarts (a mounted volume in Docker). */
  secretsFile: string;
  store?: SecretStore;
  /** Injectable for deterministic tests; defaults to crypto.randomBytes. */
  generate?: () => string;
}

/**
 * Resolve the JWT + encryption secrets, generating and persisting strong random
 * ones for a fresh zero-config node. Priority per secret: explicit env var >
 * persisted file > generated. The encryption secret falls back to the JWT secret
 * ONLY when the operator set JWT via env and nothing is persisted — that's the
 * existing-deployment case whose data is already encrypted under it, so we must
 * not mint a new (data-bricking) key. A fresh node with neither set gets two
 * independent secrets. In dev, missing secrets use fixed insecure values and are
 * not persisted. Used by the entry point.
 *
 * @complexity O(1) plus one file read/write
 */
export function loadOrCreateSecrets(
  env: NodeJS.ProcessEnv,
  options: LoadSecretsOptions,
): ResolvedSecrets {
  const { isDev, secretsFile } = options;
  const store = options.store ?? nodeFsStore;
  const generate = options.generate ?? generateStrongSecret;

  const jwtEnv = env.JWT_SECRET?.trim();
  const encEnv = env.ENCRYPTION_SECRET?.trim();

  // Dev: use fixed dev values for anything unset; never persist.
  if (isDev) {
    const jwt = resolveSecret('JWT_SECRET', jwtEnv, { isDev });
    const encryption = encEnv ? resolveSecret('ENCRYPTION_SECRET', encEnv, { isDev }) : jwt;
    return { jwt, encryption };
  }

  // Read any previously-persisted secrets. A present-but-unparseable file is a
  // hard error, not a reason to regenerate — regenerating would brick data that
  // was encrypted under the old value.
  let persisted: Partial<ResolvedSecrets> | null = null;

  if (store.exists(secretsFile)) {
    try {
      persisted = JSON.parse(store.read(secretsFile)) as Partial<ResolvedSecrets>;
    } catch {
      throw new Error(
        `Secrets file ${secretsFile} exists but could not be parsed. Refusing to ` +
          `regenerate (that would make existing encrypted data unrecoverable). Fix or ` +
          `remove the file, or set JWT_SECRET / ENCRYPTION_SECRET explicitly.`,
      );
    }
  }

  let generatedSomething = false;

  let jwt: string;

  if (jwtEnv) {
    jwt = resolveSecret('JWT_SECRET', jwtEnv, { isDev });
  } else if (persisted?.jwt) {
    // Re-validate persisted secrets rather than trusting them verbatim: a hand-edited
    // file with a weak/short value should fail closed, not boot silently exploitable.
    jwt = resolveSecret('JWT_SECRET', persisted.jwt, { isDev });
  } else {
    jwt = generate();
    generatedSomething = true;
  }

  let encryption: string;

  if (encEnv) {
    encryption = resolveSecret('ENCRYPTION_SECRET', encEnv, { isDev });
  } else if (persisted?.encryption) {
    encryption = resolveSecret('ENCRYPTION_SECRET', persisted.encryption, { isDev });
  } else if (jwtEnv) {
    // Existing deployment: JWT set via env, nothing persisted. Its private keys
    // may be encrypted under the JWT secret — fall back rather than brick them.
    encryption = jwt;
  } else {
    encryption = generate();
    generatedSomething = true;
  }

  if (generatedSomething) {
    store.write(secretsFile, JSON.stringify({ jwt, encryption }));
  }

  return { jwt, encryption };
}

// Exposed for tests that need to assert the exact rejection set / bounds.
export const _test = { KNOWN_DEFAULTS, MIN_SECRET_LENGTH, generateStrongSecret };
