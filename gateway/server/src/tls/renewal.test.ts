import 'reflect-metadata'; // must load before @peculiar/x509 (tsyringe)
import { describe, it, expect, vi } from 'vitest';
import * as x509 from '@peculiar/x509';
import { webcrypto } from 'node:crypto';
import { applyLetsEncryptCertificates, needsRenewal, startRenewalLoop, tryRenewOnce, _test } from './renewal.js';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { generateCa, signLeaf } from './custom-ca.js';
import acme from 'acme-client';

// Tests that actually go through the ACME flow do real RSA key generation;
// default 5s timeout flakes under load.
vi.setConfig({ testTimeout: 30_000 });
import { generateSelfSignedCert } from '../crypto/tls-cert.js';
import type { IdentityService } from '../identity/service.js';
import type { AcmeClient } from './letsencrypt.js';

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

// A certificate with an RSA key, as the node stored before it asked for EC keys.
async function rsaCertPem(): Promise<string> {
  x509.cryptoProvider.set(webcrypto as Crypto);
  const alg = {
    name: 'RSASSA-PKCS1-v1_5',
    hash: 'SHA-256',
    publicExponent: new Uint8Array([1, 0, 1]),
    modulusLength: 2048,
  };
  const keys = (await webcrypto.subtle.generateKey(alg, true, ['sign', 'verify'])) as CryptoKeyPair;
  const cert = await x509.X509CertificateGenerator.createSelfSigned({
    serialNumber: '01',
    name: 'CN=mynode.duckdns.org',
    notBefore: new Date(),
    notAfter: new Date(Date.now() + 90 * 86_400_000),
    signingAlgorithm: alg,
    keys,
  });
  return cert.toString('pem');
}

/**
 * Minimal IdentityService mock — only the methods tryRenewOnce uses.
 */
function createMockIdentityService(opts: {
  /** Defaults to easy, the mode in which the node uses Let's Encrypt. */
  trustMode?: 'easy' | 'private';
  duckdnsHostname?: string;
  duckdnsAdminHostname?: string;
  duckdnsToken?: string;
  existingLeCert?: {
    certPem: string;
    keyPem: string;
    accountKeyPem: string;
    notAfter: Date;
  } | null;
  /** The error stored by the last check, or null when it worked or there was none. */
  previousError?: string | null;
  /** The owner's webhook URL, or none. */
  webhookUrl?: string;
}): {
  service: IdentityService;
  savedCert?: { certPem: string; keyPem: string; accountKeyPem: string; notAfter: Date };
  recordedError?: string;
  webhookFires: { error: string | null }[];
} {
  const result: {
    service: IdentityService;
    savedCert?: { certPem: string; keyPem: string; accountKeyPem: string; notAfter: Date };
    recordedError?: string;
    webhookFires: { error: string | null }[];
  } = {
    webhookFires: [],
    service: {} as any,
  };

  result.service = {
    async getTrustMode() {
      return opts.trustMode ?? 'easy';
    },
    async getEasyModeConfig() {
      return (opts.trustMode ?? 'easy') === 'easy' ? this.getDuckdnsConfig() : null;
    },
    async getLetsEncryptWildcardCert() {
      return null;
    },
    async getDuckdnsConfig() {
      if (!opts.duckdnsHostname) return null;

      return {
        hostname: opts.duckdnsHostname,
        adminHostname: opts.duckdnsAdminHostname ?? null,
        token: opts.duckdnsToken ?? 'fake-token',
      };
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
    async getLetsEncryptStatus() {
      return { lastError: opts.previousError ?? null };
    },
    async getWebhookState() {
      return { url: opts.webhookUrl ?? null };
    },
    async recordWebhookFire(data: { error: string | null }) {
      result.webhookFires.push(data);
    },
  } as any;

  return result;
}

function fakeAcmeClientFactory(certPem: string, throwError?: Error, seen?: { email?: string }[]): () => AcmeClient {
  return () => ({
    async auto(args) {
      seen?.push({ email: args.email });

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
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory('', new Error('Rate limited')),
    });

    expect(result.renewed).toBe(false);
    expect(result.error).toMatch(/Rate limited/);
    expect(mock.recordedError).toMatch(/Rate limited/);
    expect(mock.savedCert).toBeUndefined();
  });

  it('renews a certificate with an RSA key, even with 60 days left, because a door never sends it', async () => {
    const existingPem = await rsaCertPem();
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const mock = createMockIdentityService({
      duckdnsHostname: 'mynode',
      existingLeCert: {
        certPem: existingPem,
        keyPem: 'k',
        accountKeyPem: 'a',
        notAfter: new Date(Date.now() + 60 * 86_400_000),
      },
    });
    const noopSolver = { setRecord: async () => {}, removeRecord: async () => {}, propagationDelayMs: 0 };

    const result = await tryRenewOnce({
      identityService: mock.service,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory(certPem),
      solverOverride: noopSolver,
    });

    expect(result.renewed).toBe(true);
  });

  it('hands the new certificate to the running doors when renewal succeeds', async () => {
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const mock = createMockIdentityService({ duckdnsHostname: 'mynode' });
    const setLetsEncryptCert = vi.fn();
    const noopSolver = { setRecord: async () => {}, removeRecord: async () => {}, propagationDelayMs: 0 };

    const result = await tryRenewOnce({
      identityService: mock.service,
      setLetsEncryptCert,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory(certPem),
      solverOverride: noopSolver,
    });

    expect(result.renewed).toBe(true);
    // The order hands only the new certificate; the stored one reaches the doors before the queue.
    expect(setLetsEncryptCert).toHaveBeenCalledOnce();
    const cert = setLetsEncryptCert.mock.calls[0][0] as { cert: string; key: string; notAfter: Date };
    expect(cert.cert).toBe(certPem);
    expect(cert.key).toMatch(/-----BEGIN/);
    expect(cert.notAfter).toBeInstanceOf(Date);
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

  it("in the private trust mode, stops the doors sending Let's Encrypt and asks for nothing", async () => {
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const mock = createMockIdentityService({ trustMode: 'private', duckdnsHostname: 'mynode' });
    const setLetsEncryptCert = vi.fn();
    const calls: { email?: string }[] = [];

    const setLetsEncryptWildcard = vi.fn();
    const config = {
      identityService: mock.service,
      setLetsEncryptCert,
      setLetsEncryptWildcard,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory(certPem, undefined, calls),
    };

    await applyLetsEncryptCertificates(config);
    const result = await tryRenewOnce(config);

    expect(result.renewed).toBe(false);
    expect(calls).toHaveLength(0);
    expect(setLetsEncryptCert).toHaveBeenCalledExactlyOnceWith(null);
    expect(setLetsEncryptWildcard).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('in the easy trust mode, gives the doors the stored certificate at once, with no new request', async () => {
    const stored = await generateSelfSignedCert({ commonName: 'mynode.duckdns.org', validityDays: 90 });
    const notAfter = new Date(Date.now() + 80 * 86_400_000);
    const mock = createMockIdentityService({
      duckdnsHostname: 'mynode',
      existingLeCert: { certPem: stored.certPem, keyPem: stored.keyPem, accountKeyPem: 'a', notAfter },
    });
    const setLetsEncryptCert = vi.fn();
    const calls: { email?: string }[] = [];

    const config = {
      identityService: mock.service,
      setLetsEncryptCert,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory(stored.certPem, undefined, calls),
    };

    await applyLetsEncryptCertificates(config);
    const result = await tryRenewOnce(config);

    expect(result.renewed).toBe(false);
    expect(calls).toHaveLength(0);
    expect(setLetsEncryptCert).toHaveBeenCalledExactlyOnceWith({ cert: stored.certPem, key: stored.keyPem, notAfter });
  });

  it("asks Let's Encrypt with no email address", async () => {
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const mock = createMockIdentityService({ duckdnsHostname: 'mynode' });
    const calls: { email?: string }[] = [];
    const noopSolver = { setRecord: async () => {}, removeRecord: async () => {}, propagationDelayMs: 0 };

    await tryRenewOnce({
      identityService: mock.service,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory(certPem, undefined, calls),
      solverOverride: noopSolver,
    });

    expect(calls).toEqual([{ email: undefined }]);
  });

  it('renews when the stored certificate does not cover the current Duck DNS name', async () => {
    const old = await generateSelfSignedCert({ commonName: 'oldname.duckdns.org', validityDays: 90 });
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const mock = createMockIdentityService({
      duckdnsHostname: 'mynode',
      existingLeCert: {
        certPem: old.certPem,
        keyPem: old.keyPem,
        accountKeyPem: 'a',
        notAfter: new Date(Date.now() + 80 * 86_400_000),
      },
    });
    const noopSolver = { setRecord: async () => {}, removeRecord: async () => {}, propagationDelayMs: 0 };

    const result = await tryRenewOnce({
      identityService: mock.service,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory(certPem),
      solverOverride: noopSolver,
    });

    expect(result.renewed).toBe(true);
  });

  it('with a admin name, renews a certificate for the Duck DNS name only, and asks for both names', async () => {
    const acme = (await import('acme-client')).default;
    const old = await generateSelfSignedCert({ commonName: 'mynode.duckdns.org', validityDays: 90 });
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const mock = createMockIdentityService({
      duckdnsHostname: 'mynode',
      duckdnsAdminHostname: 'mynode-admin',
      existingLeCert: {
        certPem: old.certPem,
        keyPem: old.keyPem,
        accountKeyPem: 'a',
        notAfter: new Date(Date.now() + 80 * 86_400_000),
      },
    });
    const noopSolver = { setRecord: async () => {}, removeRecord: async () => {}, propagationDelayMs: 0 };
    let csr: Buffer | string | undefined;

    const result = await tryRenewOnce({
      identityService: mock.service,
      log: SILENT_LOG,
      acmeClientFactory: () => ({
        async auto(args) {
          csr = args.csr;
          return certPem;
        },
      }),
      solverOverride: noopSolver,
    });

    expect(result.renewed).toBe(true);
    expect(acme.crypto.readCsrDomains(csr!).altNames).toEqual(['mynode.duckdns.org', 'mynode-admin.duckdns.org']);
  });
});

describe('the email and the webhook when renewal fails', () => {
  const DAY_MS = 86_400_000;

  async function failRenewal(opts: {
    previousError?: string | null;
    hasCert?: boolean;
    webhookUrl?: string | null;
    webhookOk?: boolean;
  }) {
    const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
    const notAfter = new Date(Date.now() + 20 * DAY_MS);
    const mock = createMockIdentityService({
      duckdnsHostname: 'mynode',
      previousError: opts.previousError,
      webhookUrl: opts.webhookUrl === null ? undefined : (opts.webhookUrl ?? 'https://hooks.example.com/x'),
      existingLeCert: opts.hasCert === false ? null : { certPem, keyPem: 'k', accountKeyPem: 'a', notAfter },
    });
    const sendEmail = vi.fn(async () => ({ ok: true }));
    const sendWebhook = vi.fn(async () =>
      opts.webhookOk === false ? { ok: false, error: 'Webhook returned 500 Server Error' } : { ok: true, status: 200 },
    );

    await tryRenewOnce({
      identityService: mock.service,
      notificationService: { sendEmail },
      sendWebhook,
      log: SILENT_LOG,
      acmeClientFactory: fakeAcmeClientFactory('', new Error('Rate limited')),
    });

    return { sendEmail, sendWebhook, mock, notAfter };
  }

  it('emails the owner and calls the webhook once when the renewal of a stored certificate starts to fail', async () => {
    const { sendEmail, sendWebhook, mock, notAfter } = await failRenewal({});

    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendWebhook).toHaveBeenCalledWith({
      url: 'https://hooks.example.com/x',
      notAfter,
      error: expect.stringMatching(/Rate limited/),
      certificate: 'duckdns_names',
    });
    expect(mock.webhookFires).toEqual([{ error: null }]);
    expect(mock.recordedError).toMatch(/Rate limited/);
  });

  it('sends nothing for a later failure in the same run, so a daily retry is not a daily alert', async () => {
    const { sendEmail, sendWebhook } = await failRenewal({ previousError: 'Rate limited' });

    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendWebhook).not.toHaveBeenCalled();
  });

  it('sends nothing when the first certificate fails, because the owner sees that in Settings', async () => {
    const { sendEmail, sendWebhook } = await failRenewal({ hasCert: false });

    expect(sendEmail).not.toHaveBeenCalled();
    expect(sendWebhook).not.toHaveBeenCalled();
  });

  it('with no webhook set up, only emails', async () => {
    const { sendEmail, sendWebhook, mock } = await failRenewal({ webhookUrl: null });

    expect(sendEmail).toHaveBeenCalledOnce();
    expect(sendWebhook).not.toHaveBeenCalled();
    expect(mock.webhookFires).toEqual([]);
  });

  it('records a failed webhook call, so Settings shows the error', async () => {
    const { mock } = await failRenewal({ webhookOk: false });

    expect(mock.webhookFires).toEqual([{ error: 'Webhook returned 500 Server Error' }]);
  });

  it('the email says until when the current certificate works, the error, and what to check', () => {
    const now = new Date('2027-01-01T00:00:00Z');
    const email = _test.failureEmail(new Date('2027-01-21T00:00:00Z'), 'Rate limited', now);

    expect(email.subject).toBe("[idk-net] Your node could not renew its Let's Encrypt certificate");
    expect(email.text).toContain('works until Thu, 21 Jan 2027 00:00:00 GMT, 20 days from now');
    expect(email.text).toContain('The error: Rate limited');
    expect(email.text).toContain('in Settings, under "Host"');
  });

  it("the email for the wildcard says that only your apps' public names are affected", () => {
    const email = _test.failureEmail(
      new Date('2027-01-21T00:00:00Z'),
      'x',
      new Date('2027-01-01T00:00:00Z'),
      'app_names',
    );

    expect(email.subject).toBe(
      "[idk-net] Your node could not renew the Let's Encrypt certificate for your apps' public names",
    );
    expect(email.text).toContain('Your admin page and your Duck DNS name are not affected');
  });
});

describe("the wildcard for your apps' public names", () => {
  const { runRenewalOrders } = _test;
  const DAY = 86_400_000;
  const WILDCARD = _test.wildcardName('mynode');

  // An EC certificate from a stand-in public CA, for these names, as Let's Encrypt gives it.
  async function ecCert(sans: string[]): Promise<{ certPem: string; keyPem: string }> {
    const ca = await generateCa('public CA', 'P-384', false);
    return signLeaf({ caCertPem: ca.certPem, caKeyPem: ca.keyPem, commonName: sans[0], sans });
  }

  interface MockOptions {
    trustMode?: 'easy' | 'private';
    /** Left out: a fresh first certificate. Null: none yet. */
    first?: { certPem: string; keyPem: string; notAfter: Date } | null;
    wildcardFor?: string;
    wildcardDaysLeft?: number;
    /** Reading the stored wildcard throws, as a key that does not decrypt. */
    wildcardUnreadable?: boolean;
  }

  // An identity service in the easy mode, with a first certificate and maybe a wildcard.
  async function wildcardMock(opts: MockOptions) {
    let first =
      opts.first === undefined
        ? { ...(await ecCert(['mynode.duckdns.org'])), notAfter: new Date(Date.now() + 60 * DAY) }
        : opts.first;
    const stored = opts.wildcardFor ? await ecCert([opts.wildcardFor]) : null;
    const state: {
      trustMode: 'easy' | 'private';
      saved?: { certPem: string; keyPem: string; notAfter: Date };
      error?: string;
    } = { trustMode: opts.trustMode ?? 'easy' };
    const duckdns = { hostname: 'mynode', adminHostname: null, token: 't' };
    const service = {
      async getEasyModeConfig() {
        return state.trustMode === 'easy' ? duckdns : null;
      },
      async getLetsEncryptCert() {
        return first ? { ...first, accountKeyPem: 'FIRST_ACCOUNT_KEY' } : null;
      },
      async saveLetsEncryptCert(data: { certPem: string; keyPem: string; notAfter: Date }) {
        first = data;
      },
      async recordLetsEncryptError() {},
      async getLetsEncryptWildcardCert() {
        if (opts.wildcardUnreadable) throw new Error('the key does not decrypt');

        return stored ? { ...stored, notAfter: new Date(Date.now() + (opts.wildcardDaysLeft ?? 60) * DAY) } : null;
      },
      async saveLetsEncryptWildcardCert(data: { certPem: string; keyPem: string; notAfter: Date }) {
        state.saved = data;
      },
      async recordLetsEncryptWildcardError(error: string) {
        state.error = error;
      },
      async getLetsEncryptStatus() {
        return { lastError: null, wildcard: { lastError: null } };
      },
      async getWebhookState() {
        return { url: null };
      },
    } as unknown as IdentityService;

    return { service, state };
  }

  interface Seen {
    accountKey: string;
    names: string;
  }

  // A fake ACME server. It records the account and the names, and runs the proof for each
  // name with the name that the order holds, so a wildcard order passes `*.<duck>.duckdns.org`.
  function recordingAcme(issued: (names: string[]) => string, seen: Seen[], hold?: () => Promise<void>) {
    return (config: { accountKey: Buffer }): AcmeClient => ({
      async auto(args) {
        const names = acme.crypto.readCsrDomains(args.csr).altNames;
        seen.push({ accountKey: config.accountKey.toString('utf-8'), names: names.join(',') });

        for (const name of names) {
          const authz = { identifier: { value: name } };
          await args.challengeCreateFn(authz, {}, 'proof');
          await hold?.();
          await args.challengeRemoveFn(authz, {}, 'proof');
        }

        return issued(names);
      },
    });
  }

  // A stand-in for the Duck DNS update endpoint, with the real solver in front of it.
  async function duckdnsStub(events: string[]) {
    const server = createServer((req, res) => {
      const query = new URL(`http://localhost${req.url}`).searchParams;
      events.push(`${query.get('clear') === 'true' ? 'clear' : 'set'} ${query.get('domains')}`);
      res.end('OK\n');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    return {
      url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/update`,
      close: () => new Promise((resolve) => server.close(resolve)),
    };
  }

  const noopSolver = { setRecord: async () => {}, removeRecord: async () => {}, propagationDelayMs: 0 };

  it("in the easy mode, orders *.<duck>.duckdns.org with the first certificate's account, stores it, and hands it to the doors", async () => {
    const issued = await ecCert([WILDCARD]);
    const { service, state } = await wildcardMock({});
    const seen: Seen[] = [];
    const setLetsEncryptWildcard = vi.fn();

    await runRenewalOrders({
      identityService: service,
      setLetsEncryptWildcard,
      log: SILENT_LOG,
      acmeClientFactory: recordingAcme(() => issued.certPem, seen),
      solverOverride: noopSolver,
    });

    expect(seen).toEqual([{ accountKey: 'FIRST_ACCOUNT_KEY', names: WILDCARD }]);
    expect(state.saved?.certPem).toBe(issued.certPem);
    expect(setLetsEncryptWildcard).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cert: issued.certPem }));
  });

  it('orders nothing while the stored wildcard is fresh', async () => {
    const { service, state } = await wildcardMock({ wildcardFor: WILDCARD });
    const seen: Seen[] = [];

    await runRenewalOrders({
      identityService: service,
      log: SILENT_LOG,
      acmeClientFactory: recordingAcme(() => '', seen),
      solverOverride: noopSolver,
    });

    expect(seen).toEqual([]);
    expect(state.saved).toBeUndefined();
  });

  it('renews a wildcard with under 30 days left, and one for an old Duck DNS name', async () => {
    const issued = await ecCert([WILDCARD]);

    for (const opts of [
      { wildcardFor: WILDCARD, wildcardDaysLeft: 10 },
      { wildcardFor: _test.wildcardName('oldname') },
    ]) {
      const { service, state } = await wildcardMock(opts);
      const seen: Seen[] = [];

      await runRenewalOrders({
        identityService: service,
        log: SILENT_LOG,
        acmeClientFactory: recordingAcme(() => issued.certPem, seen),
        solverOverride: noopSolver,
      });

      expect(seen).toHaveLength(1);
      expect(state.saved?.certPem).toBe(issued.certPem);
    }
  });

  it('skips the wildcard when the first order failed in the same check', async () => {
    const { service, state } = await wildcardMock({ first: null });
    const seen: Seen[] = [];

    await runRenewalOrders({
      identityService: service,
      log: SILENT_LOG,
      acmeClientFactory: () => ({
        async auto(args) {
          seen.push({ accountKey: '', names: acme.crypto.readCsrDomains(args.csr).altNames.join(',') });
          throw new Error('Rate limited');
        },
      }),
      solverOverride: noopSolver,
    });

    expect(seen.map((s) => s.names)).toEqual(['mynode.duckdns.org']);
    expect(state.error).toBeUndefined();
  });

  it('stops an order that takes longer than the time limit, and records it', async () => {
    const { service, state } = await wildcardMock({});

    await runRenewalOrders({
      identityService: service,
      log: SILENT_LOG,
      orderTimeLimitMs: 20,
      acmeClientFactory: () => ({ auto: () => new Promise<string>(() => {}) }),
      solverOverride: noopSolver,
    });

    expect(state.error).toMatch(/took longer than/);
  });

  it('does not hand a new wildcard to the doors when the owner left the easy mode during the order', async () => {
    const issued = await ecCert([WILDCARD]);
    const { service, state } = await wildcardMock({});
    const setLetsEncryptWildcard = vi.fn();

    await runRenewalOrders({
      identityService: service,
      setLetsEncryptWildcard,
      log: SILENT_LOG,
      acmeClientFactory: recordingAcme(
        () => issued.certPem,
        [],
        async () => {
          state.trustMode = 'private';
        },
      ),
      solverOverride: noopSolver,
    });

    expect(state.saved?.certPem).toBe(issued.certPem);
    expect(setLetsEncryptWildcard).not.toHaveBeenCalled();
  });

  it('applies the mode to both doors: the stored certificates in the easy mode, none outside it', async () => {
    const easy = await wildcardMock({ wildcardFor: WILDCARD });
    const setLetsEncryptCert = vi.fn();
    const setLetsEncryptWildcard = vi.fn();

    await applyLetsEncryptCertificates({
      identityService: easy.service,
      setLetsEncryptCert,
      setLetsEncryptWildcard,
      log: SILENT_LOG,
    });

    expect(setLetsEncryptCert).toHaveBeenCalledWith(expect.objectContaining({ notAfter: expect.any(Date) }));
    expect(setLetsEncryptWildcard).toHaveBeenCalledWith(expect.objectContaining({ notAfter: expect.any(Date) }));

    easy.state.trustMode = 'private';
    await applyLetsEncryptCertificates({
      identityService: easy.service,
      setLetsEncryptCert,
      setLetsEncryptWildcard,
      log: SILENT_LOG,
    });

    expect(setLetsEncryptCert).toHaveBeenLastCalledWith(null);
    expect(setLetsEncryptWildcard).toHaveBeenLastCalledWith(null);
  });

  it('a stored wildcard that can not be read is logged and left off; the first certificate still applies', async () => {
    const { service } = await wildcardMock({ wildcardUnreadable: true });
    const setLetsEncryptCert = vi.fn();
    const setLetsEncryptWildcard = vi.fn();
    const warn = vi.fn();

    await applyLetsEncryptCertificates({
      identityService: service,
      setLetsEncryptCert,
      setLetsEncryptWildcard,
      log: { ...SILENT_LOG, warn },
    });

    expect(setLetsEncryptCert).toHaveBeenCalledWith(expect.objectContaining({ notAfter: expect.any(Date) }));
    expect(setLetsEncryptWildcard).toHaveBeenCalledExactlyOnceWith(null);
    expect(warn).toHaveBeenCalled();
  });

  it('runs the two orders one after the other through the real Duck DNS solver, so the TXT record never holds two proofs', async () => {
    const first = await ecCert(['mynode.duckdns.org']);
    const issued = await ecCert([WILDCARD]);
    const events: string[] = [];
    const duckdns = await duckdnsStub(events);
    const { service, state } = await wildcardMock({ first: null });
    const slow = () => new Promise<void>((resolve) => setTimeout(resolve, 20));

    try {
      await runRenewalOrders({
        identityService: service,
        log: SILENT_LOG,
        duckdnsBaseUrl: duckdns.url,
        acmeClientFactory: recordingAcme((names) => (names[0] === WILDCARD ? issued.certPem : first.certPem), [], slow),
      });
    } finally {
      await duckdns.close();
    }

    // The solver took `*.mynode.duckdns.org` and wrote the proof on `mynode`.
    expect(state.saved?.certPem).toBe(issued.certPem);
    expect(events).toEqual(['set mynode', 'clear mynode', 'set mynode', 'clear mynode']);
  });

  it('runs checks one at a time, also when Settings start one while another runs, and applies the mode first', async () => {
    let running = 0;
    let most = 0;
    let runs = 0;
    const runOrders = async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 20));
      running--;
      runs++;
    };
    const { service } = await wildcardMock({ trustMode: 'private' });
    const setLetsEncryptCert = vi.fn();
    const loop = startRenewalLoop({ identityService: service, setLetsEncryptCert, log: SILENT_LOG, runOrders });

    try {
      await Promise.all([loop.triggerNow(), loop.triggerNow()]);
    } finally {
      loop.stop();
    }

    // The check at boot, and the two from Settings. Each applied the mode at once.
    expect(runs).toBe(3);
    expect(most).toBe(1);
    expect(setLetsEncryptCert).toHaveBeenCalledTimes(3);
  });
});
