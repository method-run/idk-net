// Let's Encrypt cert renewal orchestrator.
//
// Wraps obtainCertificate + IdentityService + a scheduled loop. Responsibilities:
//   1. On startup, if Duck DNS is configured and the LE cert is missing or
//      expiring within RENEWAL_THRESHOLD_DAYS, obtain a new one.
//   2. Every CHECK_INTERVAL_MS, repeat the check. On renewal, swap the cert
//      on the admin HTTPS server via setSecureContext (no restart needed).
//   3. Record success → clear lastError. Record failure → store the error
//      string for admin visibility.
//
// Used by the gateway entry point. The admin listener's underlying https
// server is passed in so renewals can rotate the cert without restarting.

import type { Server as HttpsServer } from 'node:https';
import type { FastifyBaseLogger } from 'fastify';
import type { IdentityService } from '../identity/service.js';
import { obtainCertificate, createDuckdnsDns01Solver, type AcmeClientFactory } from './letsencrypt.js';
import { DOOR_TLS_OPTIONS } from './policy.js';

// Renew when the cert has fewer than this many days left. Lets Encrypt certs
// are 90 days; 30 days of slack gives ample retry time if a renewal fails.
const RENEWAL_THRESHOLD_DAYS = 30;

// How often to wake up and check whether a renewal is due. Daily is enough
// since the threshold is 30 days and a 24-hour granularity loses nothing.
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface RenewalLoopConfig {
  identityService: IdentityService;
  /** Admin contact email for the ACME account. Required — without it we don't even try. */
  letsencryptEmail: string;
  /**
   * Accessor for the admin HTTPS server whose cert we should rotate after a
   * successful renewal. Returns null when the server hasn't bound yet (the
   * loop's initial tick may run before the listen callback fires; we just
   * skip the rotation that one time and the next tick catches up).
   * Calling `setSecureContext` here means clients picking up new connections
   * see the renewed cert; existing connections keep the old one until they
   * reconnect.
   */
  getAdminHttpsServer: () => HttpsServer | null;
  log: FastifyBaseLogger;
  /** Inject in tests; defaults to the real acme-client. */
  acmeClientFactory?: AcmeClientFactory;
  /** Override the ACME directory URL (production by default). */
  directoryUrl?: string;
  /** Override the DNS-01 solver. Tests inject a stub; production builds the Duck DNS solver from the admin's config. */
  solverOverride?: import('./letsencrypt.js').Dns01Solver;
}

export interface RenewalLoop {
  /** Run one renewal-check tick immediately, outside of the normal cadence. */
  triggerNow(): Promise<void>;
  /** Stop the scheduled loop. */
  stop(): void;
}

/**
 * Decide whether the stored Let's Encrypt cert is due for renewal.
 * Exposed for tests; the runtime check just calls it.
 *
 * @complexity O(1)
 */
export function needsRenewal(notAfter: Date | null, now: Date): boolean {
  if (!notAfter) return true;

  const remainingDays = (notAfter.getTime() - now.getTime()) / MS_PER_DAY;

  return remainingDays < RENEWAL_THRESHOLD_DAYS;
}

/**
 * Try to obtain a fresh cert and persist it. Best-effort: on any failure,
 * record the error string and continue. Never throws — the renewal loop
 * shouldn't crash the gateway over a one-off ACME hiccup.
 *
 * @complexity Network-bound: ACME round-trips + Duck DNS update + DNS propagation wait
 */
export async function tryRenewOnce(config: RenewalLoopConfig): Promise<{ renewed: boolean; error?: string }> {
  const { identityService, log } = config;

  try {
    const duckdnsConfig = await identityService.getDuckdnsConfig();

    if (!duckdnsConfig) {
      // Not configured for LE — that's the admin's choice, not an error.
      return { renewed: false };
    }

    const existing = await identityService.getLetsEncryptCert();

    if (!needsRenewal(existing?.notAfter ?? null, new Date())) {
      return { renewed: false };
    }

    log.info({ hostname: duckdnsConfig.hostname }, 'letsencrypt: obtaining/renewing cert');

    const solver =
      config.solverOverride ??
      createDuckdnsDns01Solver({
        hostname: duckdnsConfig.hostname,
        token: duckdnsConfig.token,
      });

    const result = await obtainCertificate({
      hostname: `${duckdnsConfig.hostname}.duckdns.org`,
      email: config.letsencryptEmail,
      solver,
      accountKeyPem: existing?.accountKeyPem,
      acmeClientFactory: config.acmeClientFactory,
      directoryUrl: config.directoryUrl,
    });

    await identityService.saveLetsEncryptCert({
      certPem: result.certPem,
      keyPem: result.keyPem,
      accountKeyPem: result.accountKeyPem,
      notAfter: result.notAfter,
    });

    const adminServer = config.getAdminHttpsServer();

    if (adminServer) {
      // Hot-swap the cert on the admin listener. Existing connections keep
      // the prior cert; new connections get the renewed one.
      // setSecureContext replaces every TLS option, so the door rules go in again.
      adminServer.setSecureContext({
        ...DOOR_TLS_OPTIONS,
        cert: result.certPem,
        key: result.keyPem,
      });
      log.info('letsencrypt: rotated admin HTTPS cert in-place');
    }

    log.info({ notAfter: result.notAfter.toISOString() }, 'letsencrypt: renewal complete');
    return { renewed: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ err: message }, 'letsencrypt: renewal failed');
    await identityService.recordLetsEncryptError(message);

    return { renewed: false, error: message };
  }
}

/**
 * Start the renewal loop. Fires once at boot (non-blocking — the gateway
 * doesn't wait for ACME before listening) and then every 24 hours. Returns
 * a handle so the boot path can `triggerNow()` or `stop()` at shutdown.
 *
 * @complexity O(1) — schedules an interval
 */
export function startRenewalLoop(config: RenewalLoopConfig): RenewalLoop {
  // Initial tick — don't block boot on it; just log unexpected failures.
  tryRenewOnce(config).catch((err) => {
    config.log.error({ err }, 'letsencrypt: initial renewal tick threw unexpectedly');
  });

  const interval = setInterval(() => {
    tryRenewOnce(config).catch((err) => {
      config.log.error({ err }, 'letsencrypt: scheduled renewal tick threw unexpectedly');
    });
  }, CHECK_INTERVAL_MS);

  return {
    async triggerNow() {
      await tryRenewOnce(config);
    },
    stop() {
      clearInterval(interval);
    },
  };
}
