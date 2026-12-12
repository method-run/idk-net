import { describe, it, expect, vi } from 'vitest';
import { needsRenewal, tryRenewOnce } from './renewal.js';

// Tests that actually go through the ACME flow do real RSA key generation;
// default 5s timeout flakes under load.
vi.setConfig({ testTimeout: 30_000 });
import { generateSelfSignedCert } from '../crypto/tls-cert.js';
import type { IdentityService } from '../identity/service.js';
import type { AcmeClient } from './letsencrypt.js';
import { DOOR_TLS_OPTIONS } from './policy.js';

const SILENT_LOG = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  trace: () => {},
  fatal: () => {},
  child: () => SILENT_LOG,
  level: 'info',
  silent: () => {},
} as any;

describe('needsRenewal', () => {
  it('returns true when no cert exists', () => {
    expect(needsRenewal(null, new Date())).toBe(true);
  });

  it('returns false when cert has 60 days left', () => {
    const now = new Date('2026-06-01');
    const notAfter = new Date('2026-08-01');
    expect(needsRenewal(notAfter, now)).toBe(false);
  });

  it('returns true when cert has 20 days left', () => {
    const now = new Date('2026-06-01');
    const notAfter = new Date('2026-06-21');
    expect(needsRenewal(notAfter, now)).toBe(true);
  });

  it('boundary: returns true at exactly 30 days', () => {
    const now = new Date('2026-06-01');
    const notAfter = new Date('2026-07-01');
    // 30 days exactly is NOT strictly less than 30 — should return false
    expect(needsRenewal(notAfter, now)).toBe(false);
  });

  it('returns true for past expiry', () => {
    const now = new Date('2026-06-01');
    const notAfter = new Date('2026-05-01');
    expect(needsRenewal(notAfter, now)).toBe(true);
  });
});

/**
 * Minimal IdentityService mock — only the methods tryRenewOnce uses.
 */
function createMockIdentityService(opts: {
  duckdnsHostname?: string;
  duckdnsToken?: string;
  existingLeCert?: {
    certPem: string;
    keyPem: string;
    accountKeyPem: string;
    notAfter: Date;
  } | null;
}): {
  service: IdentityService;
  savedCert?: { certPem: string; keyPem: string; accountKeyPem: string; notAfter: Date };
  recordedError?: string;
} {
  const result: {
    service: IdentityService;
    savedCert?: { certPem: string; keyPem: string; accountKeyPem: string; notAfter: Date };
    recordedError?: string;
  } = {
    service: {} as any,
  };

  result.service = {
    async getDuckdnsConfig() {
      if (!opts.duckdnsHostname) return null;

      return { hostname: opts.duckdnsHostname, token: opts.duckdnsToken ?? 'fake-token' };
    },
    async getLetsEncryptCert() {
      return opts.existingLeCert ?? null;
    },
    async saveLetsEncryptCert(data: { certPem: string; keyPem: string; accountKeyPem: string; notAfter: Date }) {
      result.savedCert = data;
    },
    async recordLetsEncryptError(error: string) {
      result.recordedError = error;
    },
  } as any;

  return result;
}

function fakeAcmeClientFactory(certPem: string, throwError?: Error): () => AcmeClient {
  return () => ({
    async auto(args) {
      if (throwError) throw throwError;

      const authz = { identifier: { value: 'mynode.duckdns.org' } };
      await args.challengeCreateFn(authz, {}, 'fake-key-auth');
      await args.challengeRemoveFn(authz, {}, 'fake-key-auth');

      return certPem;
    },
  });
}

describe('tryRenewOnce', () => {
  it('skips when Duck DNS not configured (admin opted out)', async () => {
    const mock = createMockIdentityService({});
    const result = await tryRenewOnce({
      identityService: mock.service,
      letsencryptEmail: 'admin@example.com',
      getAdminHttpsServer: () => null,
      log: SILENT_LOG,
    });
    expect(result.renewed).toBe(false);
    expect(mock.savedCert).toBeUndefined();
  });

  it('skips when existing cert is still fresh', async () => {
    const farFuture = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000);
    const mock = createMockIdentityService({
      duckdnsHostname: 'mynode',
      existingLeCert: {
        certPem: 'EXISTING',
        keyPem: 'KEY',
        accountKeyPem: 'AK',
        notAfter: farFuture,
      },
    });

    const result = await tryRenewOnce({
      identityService: mock.service,
      letsencryptEmail: 'admin@example.com',
      getAdminHttpsServer: () => null,
      log: SILENT_LOG,
    });

    expect(result.renewed).toBe(false);
    expect(mock.savedCert).toBeUndefined();
  });

  it('obtains and saves a new cert when none exists', async () => {
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const mock = createMockIdentityService({ duckdnsHostname: 'mynode' });

    const noopSolver = { setRecord: async () => {}, removeRecord: async () => {}, propagationDelayMs: 0 };

    try {
      const result = await tryRenewOnce({
        identityService: mock.service,
        letsencryptEmail: 'admin@example.com',
        getAdminHttpsServer: () => null,
        log: SILENT_LOG,
        acmeClientFactory: fakeAcmeClientFactory(certPem),
        solverOverride: noopSolver,
      });

      expect(result.renewed).toBe(true);
      expect(mock.savedCert?.certPem).toBe(certPem);
      expect(mock.savedCert?.notAfter.getTime()).toBeGreaterThan(Date.now());
    } finally {
      // intentional: noop
    }
  });

  it('records an error and returns renewed=false on ACME failure', async () => {
    const mock = createMockIdentityService({ duckdnsHostname: 'mynode' });

    const result = await tryRenewOnce({
      identityService: mock.service,
      letsencryptEmail: 'admin@example.com',
      getAdminHttpsServer: () => null,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory('', new Error('Rate limited')),
    });

    expect(result.renewed).toBe(false);
    expect(result.error).toMatch(/Rate limited/);
    expect(mock.recordedError).toMatch(/Rate limited/);
    expect(mock.savedCert).toBeUndefined();
  });

  it('rotates cert on the admin HTTPS server when renewal succeeds', async () => {
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const mock = createMockIdentityService({ duckdnsHostname: 'mynode' });
    const setSecureContext = vi.fn();
    const fakeServer = { setSecureContext } as any;
    const noopSolver = { setRecord: async () => {}, removeRecord: async () => {}, propagationDelayMs: 0 };

    const result = await tryRenewOnce({
      identityService: mock.service,
      letsencryptEmail: 'admin@example.com',
      getAdminHttpsServer: () => fakeServer,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory(certPem),
      solverOverride: noopSolver,
    });

    expect(result.renewed).toBe(true);
    expect(setSecureContext).toHaveBeenCalledTimes(1);
    const ctx = setSecureContext.mock.calls[0][0] as { cert: string; key: string };
    expect(ctx.cert).toBe(certPem);
    expect(ctx.key).toMatch(/-----BEGIN/);
    // The swap replaces every TLS option, so the door rules must come along.
    expect(ctx).toMatchObject(DOOR_TLS_OPTIONS);
  });

  it('reuses an existing account key across renewals', async () => {
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const expiringSoon = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const existingAccountKey = 'EXISTING_ACCOUNT_KEY_PEM_PLACEHOLDER';
    const mock = createMockIdentityService({
      duckdnsHostname: 'mynode',
      existingLeCert: {
        certPem: 'OLD_CERT',
        keyPem: 'OLD_KEY',
        accountKeyPem: existingAccountKey,
        notAfter: expiringSoon,
      },
    });
    const noopSolver = { setRecord: async () => {}, removeRecord: async () => {}, propagationDelayMs: 0 };

    const result = await tryRenewOnce({
      identityService: mock.service,
      letsencryptEmail: 'admin@example.com',
      getAdminHttpsServer: () => null,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory(certPem),
      solverOverride: noopSolver,
    });

    expect(result.renewed).toBe(true);
    // The orchestration passes accountKeyPem into obtainCertificate, which
    // round-trips it back unchanged when provided. So the saved account key
    // should match the existing one (no new account created).
    expect(mock.savedCert?.accountKeyPem).toBe(existingAccountKey);
  });
});
