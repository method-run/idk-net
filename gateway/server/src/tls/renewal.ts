// Let's Encrypt for the easy trust mode.
//
// Wraps obtainCertificate + IdentityService + a scheduled loop. Each check:
//   1. In the private mode, tells the doors to stop sending Let's Encrypt.
//   2. In the easy mode, hands the stored certificate to the doors, then gets a new one
//      when it is missing, expiring within RENEWAL_THRESHOLD_DAYS, RSA, or does not cover
//      both Duck DNS names (the name and the admin name).
//   3. Records success (clears lastError) or the failure string for the owner to see. When
//      a renewal of a stored certificate starts to fail, it emails the owner and calls the
//      owner's webhook, once.
//
// Runs at boot, once a day, and at once when the owner changes the trust mode or the Duck
// DNS name. Used by the gateway entry point, which passes setLetsEncryptCert so both doors get
// the change without a restart.

import { X509Certificate } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { IdentityService } from '../identity/service.js';
import { obtainCertificate, createDuckdnsDns01Solver, type AcmeClientFactory } from './letsencrypt.js';
import type { LetsEncryptDoorCert } from './door-certs.js';
import type { NotificationService } from '../notification/service.js';
import {
  sendRenewalFailedWebhook,
  type SendRenewalFailedInput,
  type SendWebhookResult,
} from '../net/webhook-sender.js';

// Renew when the cert has fewer than this many days left. Lets Encrypt certs
// are 90 days; 30 days of slack gives ample retry time if a renewal fails.
const RENEWAL_THRESHOLD_DAYS = 30;

// How often to wake up and check whether a renewal is due. Daily is enough
// since the threshold is 30 days and a 24-hour granularity loses nothing.
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export interface RenewalLoopConfig {
  identityService: IdentityService;
  /**
   * Tells the doors which Let's Encrypt certificate to send to callers that ask for its name.
   * Each check calls it: with the stored one in the easy mode, a new one after a renewal, and
   * null in the private mode. New connections get it; open ones keep the old one until they reconnect.
   */
  setLetsEncryptCert?: (cert: LetsEncryptDoorCert | null) => void;
  log: FastifyBaseLogger;
  /** Emails the owner when a renewal starts to fail. Without email set up, the send fails quietly. */
  notificationService?: Pick<NotificationService, 'sendEmail'>;
  /** Calls the owner's webhook when a renewal starts to fail. Inject in tests; defaults to the real sender. */
  sendWebhook?: (input: SendRenewalFailedInput) => Promise<SendWebhookResult>;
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

// A certificate with an RSA key is never sent next to the EC default (see door-certs.ts).
// Nodes stored RSA certificates before, so renew one at the next check.
function hasEcKey(certPem: string): boolean {
  return new X509Certificate(certPem).publicKey.asymmetricKeyType === 'ec';
}

// After the owner changes a Duck DNS name, or adds the admin name, the stored certificate
// does not cover every name.
function coversNames(certPem: string, hostnames: string[]): boolean {
  const x509 = new X509Certificate(certPem);

  return hostnames.every((hostname) => x509.checkHost(hostname) !== undefined);
}

/**
 * Apply the trust mode to the doors, and get a new certificate when the easy mode needs
 * one. In the private mode the doors stop sending Let's Encrypt. Best-effort: on any
 * failure, record the error string and continue. Never throws, so a one-off ACME hiccup
 * does not crash the gateway.
 *
 * @complexity Network-bound: ACME round-trips + Duck DNS update + DNS propagation wait
 */
export async function tryRenewOnce(config: RenewalLoopConfig): Promise<{ renewed: boolean; error?: string }> {
  const { identityService, log } = config;
  // The stored certificate, read in the try below. The failure email needs its end date.
  let existing: Awaited<ReturnType<IdentityService['getLetsEncryptCert']>> = null;

  try {
    const duckdnsConfig = await identityService.getDuckdnsConfig();

    // The private mode is the owner's choice, not an error. The easy mode needs Duck DNS.
    if ((await identityService.getTrustMode()) !== 'easy' || !duckdnsConfig) {
      config.setLetsEncryptCert?.(null);
      return { renewed: false };
    }

    existing = await identityService.getLetsEncryptCert();
    config.setLetsEncryptCert?.(
      existing ? { cert: existing.certPem, key: existing.keyPem, notAfter: existing.notAfter } : null,
    );

    // One certificate covers the Duck DNS name and the admin name, when one is set.
    const names = [duckdnsConfig.hostname, ...(duckdnsConfig.adminHostname ? [duckdnsConfig.adminHostname] : [])];
    const hostnames = names.map((name) => `${name}.duckdns.org`);

    if (
      existing &&
      !needsRenewal(existing.notAfter, new Date()) &&
      hasEcKey(existing.certPem) &&
      coversNames(existing.certPem, hostnames)
    ) {
      return { renewed: false };
    }

    log.info({ hostnames }, 'letsencrypt: obtaining/renewing cert');

    const solver =
      config.solverOverride ??
      createDuckdnsDns01Solver({
        hostnames: names,
        token: duckdnsConfig.token,
      });

    const result = await obtainCertificate({
      hostnames,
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

    config.setLetsEncryptCert?.({ cert: result.certPem, key: result.keyPem, notAfter: result.notAfter });

    log.info({ notAfter: result.notAfter.toISOString() }, 'letsencrypt: renewal complete');
    return { renewed: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ err: message }, 'letsencrypt: renewal failed');
    await alertFirstFailure(config, existing, message);
    await identityService.recordLetsEncryptError(message);

    return { renewed: false, error: message };
  }
}

/**
 * Email the owner and call the owner's webhook when the renewal of a stored certificate
 * starts to fail: the stored error is still empty, because a saved certificate clears it.
 * Later failures in the same run send nothing, so a daily retry does not send a daily
 * alert. A failed first issue sends nothing, because the owner is in Settings then and
 * sees the error. Never throws.
 *
 * @complexity O(1) plus one email and one webhook call
 */
async function alertFirstFailure(
  config: RenewalLoopConfig,
  existing: { notAfter: Date } | null,
  error: string,
): Promise<void> {
  if (!existing) return;

  try {
    if ((await config.identityService.getLetsEncryptStatus()).lastError !== null) return;
  } catch (err) {
    config.log.warn({ err }, 'letsencrypt: could not read the last renewal error');
    return;
  }

  await Promise.all([emailFailure(config, existing.notAfter, error), callWebhook(config, existing.notAfter, error)]);
}

// Without email set up, the send fails quietly. Never throws.
async function emailFailure(config: RenewalLoopConfig, notAfter: Date, error: string): Promise<void> {
  if (!config.notificationService) return;

  try {
    const result = await config.notificationService.sendEmail(_failureEmail(notAfter, error, new Date()));

    if (!result.ok) config.log.warn({ err: result.error }, 'letsencrypt: could not send the renewal failure email');
  } catch (err) {
    config.log.warn({ err }, 'letsencrypt: could not send the renewal failure email');
  }
}

// Record the outcome like the address-change webhook, so Settings shows it. The record
// leaves the address cursor alone. Never throws.
async function callWebhook(config: RenewalLoopConfig, notAfter: Date, error: string): Promise<void> {
  try {
    const { url } = await config.identityService.getWebhookState();

    if (!url) return;

    const send = config.sendWebhook ?? sendRenewalFailedWebhook;
    const result = await send({ url, notAfter, error });
    await config.identityService.recordWebhookFire({ error: result.ok ? null : (result.error ?? 'unknown error') });

    if (!result.ok) config.log.warn({ err: result.error }, 'letsencrypt: the renewal failure webhook failed');
  } catch (err) {
    config.log.warn({ err }, 'letsencrypt: the renewal failure webhook failed');
  }
}

// The email: what failed, how long the current certificate still works, and what to check.
function _failureEmail(notAfter: Date, error: string, now: Date): { subject: string; text: string } {
  const daysLeft = Math.max(0, Math.floor((notAfter.getTime() - now.getTime()) / MS_PER_DAY));

  return {
    subject: "[idk-net] Your node could not renew its Let's Encrypt certificate",
    text: `Your node could not renew its Let's Encrypt certificate. The current certificate works until ${notAfter.toUTCString()}, ${daysLeft} days from now. After that, browsers show a warning on your Duck DNS names.

The error: ${error}

The node tries again each day. You get this email once. If renewal works again and later fails, you get another.

Check your Duck DNS name and token in Settings, under "Host". The latest error shows in Settings, under "How devices trust your node".`,
  };
}

export const _test = { failureEmail: _failureEmail };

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
