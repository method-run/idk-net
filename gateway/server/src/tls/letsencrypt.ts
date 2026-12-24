// Let's Encrypt cert obtainment via ACME DNS-01.
//
// The gateway's HTTPS port is exposed to peers but we don't expect the admin's
// network to support inbound port 80 (the default ACME HTTP-01 path), so we
// stick to DNS-01 challenges via Duck DNS. The admin must have Duck DNS
// configured for this path to work.
//
// This module is a thin wrapper around the `acme-client` library that
// (1) hides the library specifics from the rest of the codebase, (2) takes a
// pluggable DNS-01 solver so tests can run without touching Duck DNS or
// Let's Encrypt, and (3) returns just the PEM bundle the gateway needs.
//
// Auto-renewal + cert persistence live in higher layers (Phase 3b).

import acme from 'acme-client';
import { X509Certificate } from 'node:crypto';
import { setDuckdnsTxt, clearDuckdnsTxt } from '../net/duckdns-txt.js';

/**
 * One ACME DNS-01 challenge. The solver is told to set the TXT value, then
 * told to clean it up after the validation. Both callbacks must be async.
 */
export interface Dns01Solver {
  /** Set _acme-challenge.<domain> to `keyAuthorization`. */
  setRecord(domain: string, keyAuthorization: string): Promise<void>;
  /** Best-effort removal of the TXT record after validation. */
  removeRecord(domain: string, keyAuthorization: string): Promise<void>;
  /**
   * After setRecord, give DNS some time to propagate before letting ACME
   * verify. Some authoritative DNS providers serve the record instantly to
   * some resolvers and not others; ACME servers consult their own resolvers.
   */
  propagationDelayMs: number;
}

export interface ObtainCertOptions {
  /** Fully-qualified names to put in one certificate. The first is the common name. */
  hostnames: string[];
  /** Pluggable DNS-01 challenge handler. */
  solver: Dns01Solver;
  /**
   * PEM-encoded ACME account private key. Reused across renewals so we don't
   * create a new ACME account each time (Let's Encrypt rate-limits new
   * accounts). Caller persists and provides; on first run, pass null/undefined
   * and we'll generate one — the returned bundle includes it for storage.
   */
  accountKeyPem?: string;
  /**
   * Override the ACME directory URL. Production by default; tests pass a
   * mocked URL or use staging.
   */
  directoryUrl?: string;
  /**
   * Pluggable ACME client factory. Tests inject a fake client; production
   * uses the default that constructs a real acme.Client.
   */
  acmeClientFactory?: AcmeClientFactory;
}

export interface ObtainCertResult {
  /** PEM-encoded full certificate chain (leaf + intermediates). */
  certPem: string;
  /** PEM-encoded private key for the leaf cert. */
  keyPem: string;
  /** PEM-encoded ACME account key — persist for next renewal. */
  accountKeyPem: string;
  /** Expiration as Date — used to schedule the next renewal. */
  notAfter: Date;
}

/**
 * Minimal interface our code requires of an ACME client. Matches the surface
 * of `acme.Client.auto()` so the real client and the test fake are
 * interchangeable.
 */
export interface AcmeClient {
  auto(opts: {
    csr: Buffer | string;
    /** Left out: Let's Encrypt no longer needs a contact address. */
    email?: string;
    termsOfServiceAgreed: true;
    challengePriority: ['dns-01'];
    challengeCreateFn: (
      authz: { identifier: { value: string } },
      challenge: unknown,
      keyAuthorization: string,
    ) => Promise<void>;
    challengeRemoveFn: (
      authz: { identifier: { value: string } },
      challenge: unknown,
      keyAuthorization: string,
    ) => Promise<void>;
  }): Promise<string>;
}

export type AcmeClientFactory = (config: { directoryUrl: string; accountKey: Buffer }) => AcmeClient;

const DEFAULT_DIRECTORY_URL = acme.directory.letsencrypt.production;

/**
 * Default factory that returns a real acme.Client. Production uses this;
 * tests inject a fake factory instead.
 *
 * @complexity O(1) — wraps construction only
 */
function defaultAcmeClientFactory(config: { directoryUrl: string; accountKey: Buffer }): AcmeClient {
  return new (acme as any).Client({
    directoryUrl: config.directoryUrl,
    accountKey: config.accountKey,
  }) as AcmeClient;
}

// The certificate key is EC, because a door sends a certificate picked by name only when
// its key type matches the default's (see door-certs.ts), and the personal-CA default is
// always EC. P-384 matches new personal CAs.
const CERT_KEY_CURVE = 'P-384';

/**
 * Obtain a Let's Encrypt certificate for a hostname via DNS-01 challenge.
 * Pure orchestration: ACME flow + DNS-01 callbacks + parsing of the issued
 * cert. Persistence (DB writes, scheduling) lives in higher layers.
 *
 * @complexity Network-bound: one CSR generation + ACME-server round-trips +
 *             the solver's DNS propagation wait
 */
export async function obtainCertificate(options: ObtainCertOptions): Promise<ObtainCertResult> {
  const accountKeyPem = options.accountKeyPem ?? (await acme.crypto.createPrivateKey()).toString('utf-8');

  const factory = options.acmeClientFactory ?? defaultAcmeClientFactory;
  const client = factory({
    directoryUrl: options.directoryUrl ?? DEFAULT_DIRECTORY_URL,
    accountKey: Buffer.from(accountKeyPem, 'utf-8'),
  });

  const certKey = await acme.crypto.createPrivateEcdsaKey(CERT_KEY_CURVE);
  const [commonName] = options.hostnames;
  const [keyBuf, csrBuf] = await acme.crypto.createCsr({ commonName, altNames: options.hostnames }, certKey);

  const cert = await client.auto({
    csr: csrBuf,
    termsOfServiceAgreed: true,
    challengePriority: ['dns-01'],
    challengeCreateFn: async (authz, _challenge, keyAuthorization) => {
      const domain = authz.identifier.value;
      await options.solver.setRecord(domain, keyAuthorization);

      if (options.solver.propagationDelayMs > 0) {
        await new Promise((r) => setTimeout(r, options.solver.propagationDelayMs));
      }
    },
    challengeRemoveFn: async (authz, _challenge, keyAuthorization) => {
      const domain = authz.identifier.value;
      // Cleanup failures shouldn't fail the whole renewal — log via thrown
      // error suppression. The next challenge will overwrite anyway.
      try {
        await options.solver.removeRecord(domain, keyAuthorization);
      } catch {
        // intentional: TXT cleanup is best-effort
      }
    },
  });

  const x509 = new X509Certificate(cert);

  return {
    certPem: cert,
    keyPem: keyBuf.toString('utf-8'),
    accountKeyPem,
    notAfter: new Date(x509.validTo),
  };
}

/**
 * Build a DNS-01 solver backed by the Duck DNS TXT API.
 * Used in production; tests pass a fake solver directly.
 *
 * @complexity O(1)
 */
export function createDuckdnsDns01Solver(config: {
  /** The Duck DNS names the token may set records on, without `.duckdns.org`. */
  hostnames: string[];
  token: string;
  propagationDelayMs?: number;
  /** Override for testing; defaults to the real Duck DNS endpoint. */
  baseUrl?: string;
}): Dns01Solver {
  // Duck DNS appears to honor TXT updates within seconds; 60s is conservative
  // enough that Let's Encrypt's verifier sees the record consistently.
  const DEFAULT_PROPAGATION_MS = 60_000;

  // ACME asks for `<name>.duckdns.org`; the Duck DNS API takes `<name>`. Refuse any other
  // name, so a bad order can not make the node write records it was not asked to.
  const duckdnsName = (domain: string): string => {
    // An order for a wildcard proves the name under it: `*.alice.duckdns.org` uses `alice`.
    const name = domain
      .toLowerCase()
      .replace(/^\*\./, '')
      .replace(/\.duckdns\.org$/, '');

    if (!config.hostnames.includes(name)) {
      throw new Error(`Not one of your Duck DNS names: ${domain}`);
    }

    return name;
  };

  return {
    propagationDelayMs: config.propagationDelayMs ?? DEFAULT_PROPAGATION_MS,
    async setRecord(domain, keyAuthorization) {
      // Each Duck DNS name has its own TXT record, and Duck DNS answers it for
      // _acme-challenge.<name>.duckdns.org too. So the proof for each name goes on that name.
      const result = await setDuckdnsTxt({
        hostname: duckdnsName(domain),
        token: config.token,
        value: keyAuthorization,
        baseUrl: config.baseUrl,
      });

      if (!result.ok) {
        throw new Error(`Duck DNS TXT update failed: ${result.status}`);
      }
    },
    async removeRecord(domain) {
      await clearDuckdnsTxt({
        hostname: duckdnsName(domain),
        token: config.token,
        baseUrl: config.baseUrl,
      });
    },
  };
}
