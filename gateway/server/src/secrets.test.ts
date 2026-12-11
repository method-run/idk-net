import { test, expect } from 'vitest';
import {
  resolveSecret,
  isDevEnvironment,
  loadOrCreateSecrets,
  assertDbPasswordNotDefault,
  type SecretStore,
  _test,
} from './secrets.js';

test('assertDbPasswordNotDefault: dev tolerates the idk default', () => {
  expect(() => assertDbPasswordNotDefault('postgres://idk:idk@db/idk_gateway', true)).not.toThrow();
});

test('assertDbPasswordNotDefault: prod refuses the idk default', () => {
  expect(() => assertDbPasswordNotDefault('postgres://idk:idk@db/idk_gateway', false)).toThrow(/insecure default/);
});

test('assertDbPasswordNotDefault: prod refuses other well-known defaults + an empty password', () => {
  expect(() => assertDbPasswordNotDefault('postgres://idk:postgres@db/x', false)).toThrow();
  expect(() => assertDbPasswordNotDefault('postgres://idk:password@db/x', false)).toThrow();
  expect(() => assertDbPasswordNotDefault('postgres://idk@db/x', false)).toThrow(); // no password
});

test('assertDbPasswordNotDefault: prod accepts a strong password', () => {
  expect(() => assertDbPasswordNotDefault('postgres://idk:a1b2c3d4e5f6a1b2c3d4e5f6@db/x', false)).not.toThrow();
});

test('assertDbPasswordNotDefault: an unparseable URL does not throw (the DB client surfaces it)', () => {
  expect(() => assertDbPasswordNotDefault('not a url', false)).not.toThrow();
});

const strong = 'a'.repeat(_test.MIN_SECRET_LENGTH);

const FILE = '/data/secrets.json';

/** In-memory SecretStore for tests. */
function memStore(initial: Record<string, string> = {}): { store: SecretStore; files: Map<string, string> } {
  const files = new Map(Object.entries(initial));
  return {
    files,
    store: {
      exists: (p) => files.has(p),
      read: (p) => {
        const v = files.get(p);

        if (v === undefined) throw new Error(`no such file ${p}`);

        return v;
      },
      write: (p, c) => {
        files.set(p, c);
      },
    },
  };
}

/** Deterministic, distinct secret generator for assertions. */
function seqGen(): () => string {
  let n = 0;
  return () => `generated-${n++}-${'z'.repeat(40)}`;
}

test('accepts a strong secret in production', () => {
  expect(resolveSecret('JWT_SECRET', strong, { isDev: false })).toBe(strong);
});

test('trims surrounding whitespace', () => {
  expect(resolveSecret('JWT_SECRET', `  ${strong}  `, { isDev: false })).toBe(strong);
});

test('throws in production when the secret is missing', () => {
  expect(() => resolveSecret('JWT_SECRET', undefined, { isDev: false })).toThrow(/not set/);
  expect(() => resolveSecret('JWT_SECRET', '', { isDev: false })).toThrow(/not set/);
  expect(() => resolveSecret('JWT_SECRET', '   ', { isDev: false })).toThrow(/not set/);
});

test('throws in production for every known default', () => {
  for (const def of _test.KNOWN_DEFAULTS) {
    expect(() => resolveSecret('JWT_SECRET', def, { isDev: false })).toThrow(/well-known default/);
  }
});

test('throws in production when the secret is too short', () => {
  const short = 'a'.repeat(_test.MIN_SECRET_LENGTH - 1);
  expect(() => resolveSecret('JWT_SECRET', short, { isDev: false })).toThrow(/at least/);
});

test('accepts a strong secret exactly at the minimum length', () => {
  expect(resolveSecret('JWT_SECRET', strong, { isDev: false })).toBe(strong);
});

test('dev mode tolerates a missing secret with a fixed dev value', () => {
  const resolved = resolveSecret('JWT_SECRET', undefined, { isDev: true });
  expect(resolved).toContain('dev-insecure');
  expect(resolved).toContain('JWT_SECRET');
});

test('dev mode tolerates a known default and a short secret', () => {
  expect(resolveSecret('JWT_SECRET', 'change-me-in-production-minimum-32-chars', { isDev: true })).toBeTruthy();
  expect(resolveSecret('JWT_SECRET', 'short', { isDev: true })).toBe('short');
});

test('the error message points at openssl rand -hex 32', () => {
  expect(() => resolveSecret('JWT_SECRET', undefined, { isDev: false })).toThrow(/openssl rand/);
});

test('isDevEnvironment reads IDK_DEV and NODE_ENV', () => {
  expect(isDevEnvironment({ IDK_DEV: '1' })).toBe(true);
  expect(isDevEnvironment({ NODE_ENV: 'development' })).toBe(true);
  expect(isDevEnvironment({ NODE_ENV: 'test' })).toBe(true);
  expect(isDevEnvironment({ NODE_ENV: 'production' })).toBe(false);
  expect(isDevEnvironment({})).toBe(false);
});

// --- loadOrCreateSecrets ---

test('fresh node generates two INDEPENDENT strong secrets and persists them', () => {
  const { store, files } = memStore();
  const secrets = loadOrCreateSecrets({}, { isDev: false, secretsFile: FILE, store, generate: seqGen() });

  expect(secrets.jwt).not.toBe(secrets.encryption); // independent
  expect(secrets.jwt.length).toBeGreaterThanOrEqual(_test.MIN_SECRET_LENGTH);
  expect(secrets.encryption.length).toBeGreaterThanOrEqual(_test.MIN_SECRET_LENGTH);
  expect(JSON.parse(files.get(FILE)!)).toEqual({ jwt: secrets.jwt, encryption: secrets.encryption });
});

test('restart reads persisted secrets without regenerating', () => {
  const first = memStore();
  const a = loadOrCreateSecrets({}, { isDev: false, secretsFile: FILE, store: first.store, generate: seqGen() });

  // Second boot sees the same file; a fresh (would-be-different) generator must not be used.
  const b = loadOrCreateSecrets(
    {},
    {
      isDev: false,
      secretsFile: FILE,
      store: first.store,
      generate: () => {
        throw new Error('should not generate on restart');
      },
    },
  );

  expect(b).toEqual(a);
});

test('explicit env secrets win and are not persisted', () => {
  const { store, files } = memStore();
  const secrets = loadOrCreateSecrets(
    { JWT_SECRET: strong, ENCRYPTION_SECRET: 'b'.repeat(40) },
    {
      isDev: false,
      secretsFile: FILE,
      store,
      generate: () => {
        throw new Error('should not generate');
      },
    },
  );

  expect(secrets.jwt).toBe(strong);
  expect(secrets.encryption).toBe('b'.repeat(40));
  expect(files.has(FILE)).toBe(false); // nothing persisted
});

test('existing deployment (JWT env only, no file) falls encryption back to JWT — never bricks data', () => {
  const { store, files } = memStore();
  const secrets = loadOrCreateSecrets(
    { JWT_SECRET: strong },
    {
      isDev: false,
      secretsFile: FILE,
      store,
      generate: () => {
        throw new Error('should not generate');
      },
    },
  );

  expect(secrets.encryption).toBe(secrets.jwt); // backward-compatible fallback
  expect(files.has(FILE)).toBe(false);
});

test('JWT env + persisted encryption uses the independent persisted encryption', () => {
  const { store } = memStore({ [FILE]: JSON.stringify({ encryption: 'persisted-enc-'.padEnd(40, 'q') }) });
  const secrets = loadOrCreateSecrets({ JWT_SECRET: strong }, { isDev: false, secretsFile: FILE, store });

  expect(secrets.jwt).toBe(strong);
  expect(secrets.encryption).toBe('persisted-enc-'.padEnd(40, 'q'));
});

test('a corrupt secrets file throws instead of regenerating (avoids bricking data)', () => {
  const { store } = memStore({ [FILE]: 'not json{' });
  expect(() => loadOrCreateSecrets({}, { isDev: false, secretsFile: FILE, store })).toThrow(/could not be parsed/);
});

test('production rejects a known-default JWT env even with generation available', () => {
  const { store } = memStore();
  expect(() =>
    loadOrCreateSecrets(
      { JWT_SECRET: 'change-me-in-production-minimum-32-chars' },
      { isDev: false, secretsFile: FILE, store, generate: seqGen() },
    ),
  ).toThrow(/well-known default/);
});

test('dev with nothing set uses fixed dev values and does not persist', () => {
  const { store, files } = memStore();
  const secrets = loadOrCreateSecrets(
    {},
    {
      isDev: true,
      secretsFile: FILE,
      store,
      generate: () => {
        throw new Error('no gen in dev');
      },
    },
  );

  expect(secrets.jwt).toContain('dev-insecure');
  expect(secrets.encryption).toBe(secrets.jwt); // dev falls back for simplicity
  expect(files.has(FILE)).toBe(false);
});

test('generateStrongSecret produces a value that passes the production guard', () => {
  const s = _test.generateStrongSecret();
  expect(() => resolveSecret('JWT_SECRET', s, { isDev: false })).not.toThrow();
  expect(s.length).toBeGreaterThanOrEqual(_test.MIN_SECRET_LENGTH);
});
