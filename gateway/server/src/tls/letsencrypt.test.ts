import { createPrivateKey } from 'node:crypto';
import { describe, it, expect, vi } from 'vitest';
import { generateSelfSignedCert } from '../crypto/tls-cert.js';

// RSA key generation in acme.crypto.createPrivateKey + the self-signed test
// cert factory adds ~2-3s per test. Default 5s timeout flakes under load.
vi.setConfig({ testTimeout: 30_000 });
import { obtainCertificate, createDuckdnsDns01Solver, type AcmeClient, type Dns01Solver } from './letsencrypt.js';

/**
 * A fake ACME client that pretends to run the protocol: it invokes the
 * challenge callbacks (so the solver under test gets exercised) and then
 * returns a real-looking PEM cert. The cert itself is a self-signed one we
 * generate locally — good enough to parse with X509Certificate so the
 * orchestration's "extract notAfter" path runs.
 */
function createFakeAcmeClient(opts: {
  hostname: string;
  certPem: string;
  /** Optional spy hooks for tests that want to assert on challenge order. */
  onChallengeCreate?: () => void;
  onChallengeRemove?: () => void;
  /** Make the auto() flow throw to simulate ACME-server failure. */
  throwOnAuto?: Error;
}): AcmeClient {
  return {
    async auto(args) {
      if (opts.throwOnAuto) throw opts.throwOnAuto;

      const fakeAuthz = { identifier: { value: opts.hostname } };
      const fakeChallenge = {};
      const fakeKeyAuth = 'fake-key-authorization';
      await args.challengeCreateFn(fakeAuthz, fakeChallenge, fakeKeyAuth);
      opts.onChallengeCreate?.();
      await args.challengeRemoveFn(fakeAuthz, fakeChallenge, fakeKeyAuth);
      opts.onChallengeRemove?.();

      return opts.certPem;
    },
  };
}

async function generateFakeCertPem(): Promise<string> {
  // The orchestration only uses X509Certificate to read notAfter, so any valid
  // self-signed PEM does the job.
  const { certPem } = await generateSelfSignedCert({ commonName: 'test', validityDays: 90 });
  return certPem;
}

describe('obtainCertificate', () => {
  it('returns a cert + key + accountKey + notAfter', async () => {
    const fakeCert = await generateFakeCertPem();
    const setRecord = vi.fn(async () => {});
    const removeRecord = vi.fn(async () => {});
    const solver: Dns01Solver = {
      setRecord,
      removeRecord,
      propagationDelayMs: 0,
    };

    const result = await obtainCertificate({
      hostnames: ['mynode.duckdns.org'],
      solver,
      acmeClientFactory: () => createFakeAcmeClient({ hostname: 'mynode.duckdns.org', certPem: fakeCert }),
    });

    expect(result.certPem).toBe(fakeCert);
    // An EC key, because a door sends a certificate picked by name only when its key type
    // matches the default's, and the personal-CA default is always EC.
    expect(createPrivateKey(result.keyPem).asymmetricKeyDetails?.namedCurve).toBe('secp384r1');
    expect(result.accountKeyPem).toMatch(/-----BEGIN/);
    expect(result.notAfter.getTime()).toBeGreaterThan(Date.now());
  });

  it('invokes the DNS-01 solver setRecord then removeRecord, with the domain', async () => {
    const fakeCert = await generateFakeCertPem();
    const calls: { kind: 'set' | 'remove'; domain: string; keyAuth: string }[] = [];
    const solver: Dns01Solver = {
      propagationDelayMs: 0,
      async setRecord(domain, keyAuth) {
        calls.push({ kind: 'set', domain, keyAuth });
      },
      async removeRecord(domain, keyAuth) {
        calls.push({ kind: 'remove', domain, keyAuth });
      },
    };

    await obtainCertificate({
      hostnames: ['mynode.duckdns.org'],
      solver,
      acmeClientFactory: () => createFakeAcmeClient({ hostname: 'mynode.duckdns.org', certPem: fakeCert }),
    });

    expect(calls).toEqual([
      { kind: 'set', domain: 'mynode.duckdns.org', keyAuth: 'fake-key-authorization' },
      { kind: 'remove', domain: 'mynode.duckdns.org', keyAuth: 'fake-key-authorization' },
    ]);
  });

  it('reuses provided accountKey instead of generating a new one', async () => {
    const fakeCert = await generateFakeCertPem();
    const reusableKey = (await import('acme-client')).default.crypto.createPrivateKey().toString();
    const accountKeyPem = String(reusableKey);
    const solver: Dns01Solver = {
      propagationDelayMs: 0,
      async setRecord() {},
      async removeRecord() {},
    };

    const result = await obtainCertificate({
      hostnames: ['mynode.duckdns.org'],
      solver,
      accountKeyPem,
      acmeClientFactory: () => createFakeAcmeClient({ hostname: 'mynode.duckdns.org', certPem: fakeCert }),
    });

    expect(result.accountKeyPem).toBe(accountKeyPem);
  });

  it('propagates ACME-server failures (e.g. rate limit)', async () => {
    const solver: Dns01Solver = {
      propagationDelayMs: 0,
      async setRecord() {},
      async removeRecord() {},
    };

    await expect(
      obtainCertificate({
        hostnames: ['mynode.duckdns.org'],
        solver,
        acmeClientFactory: () =>
          createFakeAcmeClient({
            hostname: 'mynode.duckdns.org',
            certPem: '',
            throwOnAuto: new Error('Rate limited'),
          }),
      }),
    ).rejects.toThrow(/Rate limited/);
  });

  it('honors solver.propagationDelayMs', async () => {
    const fakeCert = await generateFakeCertPem();
    const start = Date.now();
    const solver: Dns01Solver = {
      propagationDelayMs: 50,
      async setRecord() {},
      async removeRecord() {},
    };

    await obtainCertificate({
      hostnames: ['mynode.duckdns.org'],
      solver,
      acmeClientFactory: () => createFakeAcmeClient({ hostname: 'mynode.duckdns.org', certPem: fakeCert }),
    });

    const elapsed = Date.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(50);
  });

  it('asks for one certificate for every name, with the first as the common name', async () => {
    const acme = (await import('acme-client')).default;
    const fakeCert = await generateFakeCertPem();
    let csr: Buffer | string | undefined;
    const solver: Dns01Solver = { propagationDelayMs: 0, async setRecord() {}, async removeRecord() {} };

    await obtainCertificate({
      hostnames: ['mynode.duckdns.org', 'mynode-admin.duckdns.org'],
      solver,
      acmeClientFactory: () => ({
        async auto(args) {
          csr = args.csr;
          return fakeCert;
        },
      }),
    });

    const domains = acme.crypto.readCsrDomains(csr!);
    expect(domains.commonName).toBe('mynode.duckdns.org');
    expect(domains.altNames).toEqual(['mynode.duckdns.org', 'mynode-admin.duckdns.org']);
  });

  it('swallows solver.removeRecord failures (cleanup is best-effort)', async () => {
    const fakeCert = await generateFakeCertPem();
    const solver: Dns01Solver = {
      propagationDelayMs: 0,
      async setRecord() {},
      async removeRecord() {
        throw new Error('Duck DNS cleanup KO');
      },
    };

    // Should NOT throw despite the cleanup failure.
    const result = await obtainCertificate({
      hostnames: ['mynode.duckdns.org'],
      solver,
      acmeClientFactory: () => createFakeAcmeClient({ hostname: 'mynode.duckdns.org', certPem: fakeCert }),
    });
    expect(result.certPem).toBe(fakeCert);
  });
});

describe('createDuckdnsDns01Solver', () => {
  it('calls Duck DNS TXT set with the configured hostname + token', async () => {
    // Stub the Duck DNS endpoint via baseUrl override.
    const { createServer } = await import('node:http');
    const calls: string[] = [];
    const server = createServer((req, res) => {
      calls.push(req.url ?? '');
      res.end('OK\n');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();

    if (!addr || typeof addr === 'string') throw new Error('bad listen');

    const baseUrl = `http://127.0.0.1:${addr.port}/update`;

    const solver = createDuckdnsDns01Solver({
      hostnames: ['mynode'],
      token: 'abc-123',
      propagationDelayMs: 0,
      baseUrl,
    });

    await solver.setRecord('mynode.duckdns.org', 'key-auth-value');
    await solver.removeRecord('mynode.duckdns.org', 'key-auth-value');

    server.close();

    expect(calls).toHaveLength(2);
    const setUrl = new URL(`http://localhost${calls[0]}`);
    expect(setUrl.searchParams.get('domains')).toBe('mynode');
    expect(setUrl.searchParams.get('token')).toBe('abc-123');
    expect(setUrl.searchParams.get('txt')).toBe('key-auth-value');

    const clearUrl = new URL(`http://localhost${calls[1]}`);
    expect(clearUrl.searchParams.get('clear')).toBe('true');
  });

  it('sets the proof record on the name that ACME asks about, and refuses other names', async () => {
    const { createServer } = await import('node:http');
    const domains: (string | null)[] = [];
    const server = createServer((req, res) => {
      domains.push(new URL(`http://localhost${req.url}`).searchParams.get('domains'));
      res.end('OK\n');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();

    if (!addr || typeof addr === 'string') throw new Error('bad listen');

    const solver = createDuckdnsDns01Solver({
      hostnames: ['mynode', 'mynode-admin'],
      token: 'abc-123',
      propagationDelayMs: 0,
      baseUrl: `http://127.0.0.1:${addr.port}/update`,
    });

    await solver.setRecord('mynode-admin.duckdns.org', 'a');
    await solver.removeRecord('mynode-admin.duckdns.org', 'a');
    await solver.setRecord('mynode.duckdns.org', 'b');
    // A wildcard order proves the name under it.
    await solver.setRecord('*.mynode.duckdns.org', 'w');
    await expect(solver.setRecord('someone-else.duckdns.org', 'c')).rejects.toThrow(/Not one of your Duck DNS names/);
    await expect(solver.setRecord('*.someone-else.duckdns.org', 'c')).rejects.toThrow(/Not one of your Duck DNS names/);
    await expect(solver.setRecord('x.mynode.duckdns.org', 'c')).rejects.toThrow(/Not one of your Duck DNS names/);
    server.close();

    expect(domains).toEqual(['mynode-admin', 'mynode-admin', 'mynode', 'mynode']);
  });

  it('throws on Duck DNS KO from setRecord', async () => {
    const { createServer } = await import('node:http');
    const server = createServer((_req, res) => {
      res.end('KO\n');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();

    if (!addr || typeof addr === 'string') throw new Error('bad listen');

    const solver = createDuckdnsDns01Solver({
      hostnames: ['mynode'],
      token: 'bad-token',
      propagationDelayMs: 0,
      baseUrl: `http://127.0.0.1:${addr.port}/update`,
    });

    await expect(solver.setRecord('mynode.duckdns.org', 'x')).rejects.toThrow(/KO/);
    server.close();
  });
});
