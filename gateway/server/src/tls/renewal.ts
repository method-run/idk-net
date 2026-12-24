// Let's Encrypt for the easy trust mode.
//
// Two certificates: one for the Duck DNS name and the admin name, and in the easy mode a
// wildcard for `*.<duck>.duckdns.org`, which covers your apps' public names. Each trigger:
//   1. At once, outside the queue: hands both stored certificates to the doors in the easy
//      mode, or stops both outside it.
//   2. In the queue: gets a new certificate when the stored one is missing, expiring within
//      RENEWAL_THRESHOLD_DAYS, RSA, or does not cover its names. First the Duck DNS names,
//      then the wildcard. The wildcard uses the first certificate's ACME account, so it
//      waits for that one, and it is skipped when the first order failed in the same check.
//   3. Records success (clears the last error) or the failure for the owner to see. When the
//      renewal of a stored certificate starts to fail, it emails the owner and calls the
//      owner's webhook, once.
//
// Duck DNS keeps one TXT record for each name, and both orders prove `<duck>.duckdns.org`.
// So orders never run at the same time: the queue runs one check at a time, and a check
// runs its two orders one after the other.
//
// Runs at boot, once a day, and at once when the owner changes the trust mode or the Duck
// DNS name. Used by the gateway entry point, which passes the door setters so both doors get
// the change without a restart.

import { X509Certificate } from 'node:crypto';
import type { FastifyBaseLogger } from 'fastify';
import type { DuckdnsConfig, IdentityService } from '../identity/service.js';
import {
  obtainCertificate,
  createDuckdnsDns01Solver,
  type AcmeClientFactory,
  type Dns01Solver,
  type ObtainCertResult,
} from './letsencrypt.js';
import type { LetsEncryptDoorCert } from './door-certs.js';
import type { NotificationService } from '../notification/service.js';
import {
  sendRenewalFailedWebhook,
  type RenewalCertificate,
  type SendRenewalFailedInput,
  type SendWebhookResult,
} from '../net/webhook-sender.js';

// Renew when the cert has fewer than this many days left. Lets Encrypt certs
// are 90 days; 30 days of slack gives ample retry time if a renewal fails.
const RENEWAL_THRESHOLD_DAYS = 30;

// How often to wake up and check whether a renewal is due. Daily is enough
// since the threshold is 30 days and a 24-hour granularity loses nothing.
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

// The longest one order may take before the queue moves on. A normal order takes one to
// three minutes, most of it the wait for DNS. acme-client can not cancel an order, so a
// late one may still write its TXT record; the next order's proof then fails and is tried
// again the next day.
const ORDER_TIME_LIMIT_MS = 10 * 60 * 1000;

// A label to test the wildcard against: a wildcard for the Duck DNS name covers it.
const WILDCARD_TEST_LABEL = 'app';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_PER_MINUTE = 60 * 1000;

export interface RenewalLoopConfig {
  identityService: IdentityService;
  /**
   * Tells the doors which Let's Encrypt certificate to send to callers that ask for its name:
   * the stored one in the easy mode, a new one after a renewal, and null outside the easy
   * mode. New connections get it; open ones keep the old one until they reconnect.
   */
  setLetsEncryptCert?: (cert: LetsEncryptDoorCert | null) => void;
  /** Like setLetsEncryptCert, for the wildcard that covers your apps' public names. */
  setLetsEncryptWildcard?: (cert: LetsEncryptDoorCert | null) => void;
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
  solverOverride?: Dns01Solver;
  /** Tests only: the Duck DNS endpoint for the real solver, and a wait of 0 for DNS. */
  duckdnsBaseUrl?: string;
  /** Tests only: a shorter time limit for one order. */
  orderTimeLimitMs?: number;
  /** Tests only: replace the orders of one check, to see that checks never overlap. */
  runOrders?: (config: RenewalLoopConfig) => Promise<void>;
}

export interface RenewalLoop {
  /** Apply the mode to the doors at once, then run one check in the queue. */
  triggerNow(): Promise<void>;
  /** Stop the scheduled loop. */
  stop(): void;
}

/** A stored certificate, as the doors need it. */
interface StoredCert {
  certPem: string;
  keyPem: string;
  notAfter: Date;
}

/** What differs between the two certificates. The rest of the flow is shared. */
interface CertificateKind {
  /** For the logs. */
  label: string;
  /** For the email and the webhook. */
  certificate: RenewalCertificate;
  /** The names in the order, such as `alice.duckdns.org` or `*.alice.duckdns.org`. */
  hostnames(duckdns: DuckdnsConfig): string[];
  /** The Duck DNS names the proof records go on, without `.duckdns.org`. */
  proofNames(duckdns: DuckdnsConfig): string[];
  /** True when the stored certificate covers what the order would ask for. */
  covers(certPem: string, duckdns: DuckdnsConfig): boolean;
  read(identity: IdentityService): Promise<StoredCert | null>;
  /** The ACME account key: a stored one, undefined for a new account, or null to wait. */
  accountKey(identity: IdentityService, stored: StoredCert | null): Promise<string | undefined | null>;
  save(identity: IdentityService, result: ObtainCertResult): Promise<void>;
  recordError(identity: IdentityService, error: string): Promise<void>;
  lastError(identity: IdentityService): Promise<string | null>;
  doors(config: RenewalLoopConfig): ((cert: LetsEncryptDoorCert | null) => void) | undefined;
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
 * True when the certificate has an EC key. One with an RSA key is never sent next to the
 * EC default (see door-certs.ts). Nodes stored RSA certificates before, so renew one.
 *
 * @complexity O(1) plus one certificate parse
 */
function _hasEcKey(certPem: string): boolean {
  return new X509Certificate(certPem).publicKey.asymmetricKeyType === 'ec';
}

/**
 * True when the certificate covers every name. After the owner changes a Duck DNS name, or
 * adds the admin name, the stored certificate does not.
 *
 * @complexity O(n) where n is the number of names
 */
function _coversNames(certPem: string, hostnames: string[]): boolean {
  const x509 = new X509Certificate(certPem);

  return hostnames.every((hostname) => x509.checkHost(hostname) !== undefined);
}

/**
 * The wildcard name for your apps' public names under a Duck DNS name.
 *
 * @complexity O(1)
 */
function _wildcardName(duckdnsHostname: string): string {
  return `*.${duckdnsHostname}.duckdns.org`;
}

/**
 * The Duck DNS names one certificate proves: the name, and the admin name when one is set.
 *
 * @complexity O(1)
 */
function _duckdnsNames(duckdns: DuckdnsConfig): string[] {
  return [duckdns.hostname, ...(duckdns.adminHostname ? [duckdns.adminHostname] : [])];
}

/** The certificate for the Duck DNS name and the admin name. */
const DUCKDNS_NAMES: CertificateKind = {
  label: 'certificate',
  certificate: 'duckdns_names',
  hostnames: (duckdns) => _duckdnsNames(duckdns).map((name) => `${name}.duckdns.org`),
  proofNames: _duckdnsNames,
  covers: (certPem, duckdns) => _coversNames(certPem, DUCKDNS_NAMES.hostnames(duckdns)),
  read: (identity) => identity.getLetsEncryptCert(),
  accountKey: async (_identity, stored) => (stored as { accountKeyPem?: string } | null)?.accountKeyPem,
  save: (identity, result) => identity.saveLetsEncryptCert(result),
  recordError: (identity, error) => identity.recordLetsEncryptError(error),
  lastError: async (identity) => (await identity.getLetsEncryptStatus()).lastError,
  doors: (config) => config.setLetsEncryptCert,
};

/** The wildcard for your apps' public names. It uses the first certificate's ACME account. */
const APP_NAMES: CertificateKind = {
  label: 'wildcard for app names',
  certificate: 'app_names',
  hostnames: (duckdns) => [_wildcardName(duckdns.hostname)],
  proofNames: (duckdns) => [duckdns.hostname],
  // A wildcard for an old Duck DNS name does not cover an app under the current one.
  covers: (certPem, duckdns) => _coversNames(certPem, [`${WILDCARD_TEST_LABEL}.${duckdns.hostname}.duckdns.org`]),
  read: (identity) => identity.getLetsEncryptWildcardCert(),
  // Without the first certificate, wait: a new account each check would hit Let's
  // Encrypt's limit on new accounts.
  accountKey: async (identity) => (await identity.getLetsEncryptCert())?.accountKeyPem ?? null,
  save: (identity, result) => identity.saveLetsEncryptWildcardCert(result),
  recordError: (identity, error) => identity.recordLetsEncryptWildcardError(error),
  lastError: async (identity) => (await identity.getLetsEncryptStatus()).wildcard?.lastError ?? null,
  doors: (config) => config.setLetsEncryptWildcard,
};

/**
 * The work, or an error when it takes longer than the limit.
 *
 * @complexity O(1) plus the work
 */
function _withTimeLimit<T>(work: Promise<T>, limitMs: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(
      () => reject(new Error(`${what} took longer than ${Math.round(limitMs / MS_PER_MINUTE)} minutes`)),
      limitMs,
    );
  });

  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

/**
 * The Duck DNS settings when the easy mode is on, or null. A failed read counts as off,
 * and is logged. Never throws.
 *
 * @complexity O(1) plus one database read
 */
async function _easyMode(config: RenewalLoopConfig): Promise<DuckdnsConfig | null> {
  try {
    return await config.identityService.getEasyModeConfig();
  } catch (err) {
    config.log.warn({ err }, 'letsencrypt: could not read the trust mode');
    return null;
  }
}

/**
 * Hand both stored certificates to the doors in the easy mode, or stop both outside it. A
 * stored certificate that can not be read (such as a key that does not decrypt) is logged
 * and left off; the next order replaces it. Runs at boot and at each trigger, outside the
 * queue, so a mode change reaches the doors at once. Never throws.
 *
 * @complexity O(1) plus up to three database reads
 */
export async function applyLetsEncryptCertificates(config: RenewalLoopConfig): Promise<void> {
  const easy = await _easyMode(config);

  for (const kind of [DUCKDNS_NAMES, APP_NAMES]) {
    const setDoors = kind.doors(config);

    if (!easy) {
      setDoors?.(null);
      continue;
    }

    try {
      const stored = await kind.read(config.identityService);
      setDoors?.(stored ? { cert: stored.certPem, key: stored.keyPem, notAfter: stored.notAfter } : null);
    } catch (err) {
      config.log.warn({ err }, `letsencrypt: could not read the stored ${kind.label}; the doors do not send it`);
      setDoors?.(null);
    }
  }
}

/**
 * Get a new certificate of one kind when the stored one needs it, store it, and hand it to
 * the doors while the easy mode is still on. Best-effort: on any failure, record the error
 * and continue. Never throws, so a one-off ACME hiccup does not crash the gateway.
 *
 * @complexity Network-bound: ACME round-trips + Duck DNS update + DNS propagation wait
 */
async function _renewOne(
  config: RenewalLoopConfig,
  kind: CertificateKind,
  duckdns: DuckdnsConfig,
): Promise<{ renewed: boolean; error?: string }> {
  const { identityService, log } = config;
  // The stored certificate. The failure email needs its end date.
  let stored: StoredCert | null = null;

  try {
    stored = await kind.read(identityService);

    if (
      stored &&
      !needsRenewal(stored.notAfter, new Date()) &&
      _hasEcKey(stored.certPem) &&
      kind.covers(stored.certPem, duckdns)
    ) {
      return { renewed: false };
    }

    const accountKeyPem = await kind.accountKey(identityService, stored);

    if (accountKeyPem === null) return { renewed: false };

    const hostnames = kind.hostnames(duckdns);
    log.info({ hostnames }, `letsencrypt: obtaining/renewing the ${kind.label}`);

    const solver =
      config.solverOverride ??
      createDuckdnsDns01Solver({
        hostnames: kind.proofNames(duckdns),
        token: duckdns.token,
        ...(config.duckdnsBaseUrl ? { baseUrl: config.duckdnsBaseUrl, propagationDelayMs: 0 } : {}),
      });

    const result = await _withTimeLimit(
      obtainCertificate({
        hostnames,
        solver,
        accountKeyPem,
        acmeClientFactory: config.acmeClientFactory,
        directoryUrl: config.directoryUrl,
      }),
      config.orderTimeLimitMs ?? ORDER_TIME_LIMIT_MS,
      `The order for the ${kind.label}`,
    );

    await kind.save(identityService, result);

    // The owner may have left the easy mode during the order. Then the doors stay off.
    if (await _easyMode(config)) {
      kind.doors(config)?.({ cert: result.certPem, key: result.keyPem, notAfter: result.notAfter });
    }

    log.info({ notAfter: result.notAfter.toISOString() }, `letsencrypt: the ${kind.label} is renewed`);
    return { renewed: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ err: message }, `letsencrypt: the ${kind.label} renewal failed`);
    await alertFirstFailure(config, kind, stored, message);
    await kind.recordError(identityService, message);

    return { renewed: false, error: message };
  }
}

/**
 * The order for the certificate for the Duck DNS name and the admin name, in the easy
 * mode. Never throws.
 *
 * @complexity Network-bound: one ACME order at most
 */
export async function tryRenewOnce(config: RenewalLoopConfig): Promise<{ renewed: boolean; error?: string }> {
  const easy = await _easyMode(config);

  return easy ? _renewOne(config, DUCKDNS_NAMES, easy) : { renewed: false };
}

/**
 * The orders of one check: the Duck DNS names, then the wildcard for your apps' public
 * names, one after the other, because both write the TXT record of `<duck>.duckdns.org`.
 * The wildcard is skipped when the first order failed. Never throws.
 *
 * @complexity Network-bound: up to two ACME orders
 */
async function _runRenewalOrders(config: RenewalLoopConfig): Promise<void> {
  const easy = await _easyMode(config);

  if (!easy) return;

  const first = await _renewOne(config, DUCKDNS_NAMES, easy);

  if (first.error) {
    config.log.info('letsencrypt: the wildcard for app names waits for the next check');
    return;
  }

  await _renewOne(config, APP_NAMES, easy);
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
  kind: CertificateKind,
  stored: { notAfter: Date } | null,
  error: string,
): Promise<void> {
  if (!stored) return;

  try {
    if ((await kind.lastError(config.identityService)) !== null) return;
  } catch (err) {
    config.log.warn({ err }, 'letsencrypt: could not read the last renewal error');
    return;
  }

  await Promise.all([
    emailFailure(config, kind.certificate, stored.notAfter, error),
    callWebhook(config, kind.certificate, stored.notAfter, error),
  ]);
}

/**
 * Email the owner about a failed renewal. Without email set up, the send fails quietly.
 * Never throws.
 *
 * @complexity O(1) plus one email
 */
async function emailFailure(
  config: RenewalLoopConfig,
  certificate: RenewalCertificate,
  notAfter: Date,
  error: string,
): Promise<void> {
  if (!config.notificationService) return;

  try {
    const result = await config.notificationService.sendEmail(_failureEmail(notAfter, error, new Date(), certificate));

    if (!result.ok) config.log.warn({ err: result.error }, 'letsencrypt: could not send the renewal failure email');
  } catch (err) {
    config.log.warn({ err }, 'letsencrypt: could not send the renewal failure email');
  }
}

/**
 * Call the owner's webhook about a failed renewal. Record the outcome like the
 * address-change webhook, so Settings shows it. The record leaves the address cursor
 * alone. Never throws.
 *
 * @complexity O(1) plus one webhook call
 */
async function callWebhook(
  config: RenewalLoopConfig,
  certificate: RenewalCertificate,
  notAfter: Date,
  error: string,
): Promise<void> {
  try {
    const { url } = await config.identityService.getWebhookState();

    if (!url) return;

    const send = config.sendWebhook ?? sendRenewalFailedWebhook;
    const result = await send({ url, notAfter, error, certificate });
    await config.identityService.recordWebhookFire({ error: result.ok ? null : (result.error ?? 'unknown error') });

    if (!result.ok) config.log.warn({ err: result.error }, 'letsencrypt: the renewal failure webhook failed');
  } catch (err) {
    config.log.warn({ err }, 'letsencrypt: the renewal failure webhook failed');
  }
}

/**
 * The email: which certificate failed, how long it still works, what stops working, and
 * what to check. The wildcard affects only your apps' public names.
 *
 * @complexity O(1)
 */
function _failureEmail(
  notAfter: Date,
  error: string,
  now: Date,
  certificate: RenewalCertificate = 'duckdns_names',
): { subject: string; text: string } {
  const daysLeft = Math.max(0, Math.floor((notAfter.getTime() - now.getTime()) / MS_PER_DAY));
  const apps = certificate === 'app_names';
  const which = apps ? "the Let's Encrypt certificate for your apps' public names" : "its Let's Encrypt certificate";
  const affected = apps
    ? "on your apps' public names. Your admin page and your Duck DNS name are not affected"
    : 'on your Duck DNS names';

  return {
    subject: `[idk-net] Your node could not renew ${which}`,
    text: `Your node could not renew ${which}. The current certificate works until ${notAfter.toUTCString()}, ${daysLeft} days from now. After that, browsers show a warning ${affected}.

The error: ${error}

The node tries again each day. You get this email once. If renewal works again and later fails, you get another.

Check your Duck DNS name and token in Settings, under "Host". The latest error shows in Settings, under "How devices trust your node".`,
  };
}

// Implementation details exposed for unit testing
export const _test = {
  failureEmail: _failureEmail,
  wildcardName: _wildcardName,
  runRenewalOrders: _runRenewalOrders,
};

/**
 * Start the renewal loop. Fires once at boot (non-blocking: the gateway does not wait for
 * ACME before listening) and then every 24 hours. Each trigger applies the mode to the
 * doors at once, then queues the orders, so orders never overlap. Returns a handle so
 * Settings can `triggerNow()`, and shutdown can `stop()`.
 *
 * @complexity O(1) to schedule; each trigger is network-bound
 */
export function startRenewalLoop(config: RenewalLoopConfig): RenewalLoop {
  let queue: Promise<void> = Promise.resolve();
  const trigger = async (): Promise<void> => {
    await applyLetsEncryptCertificates(config);

    const next = queue.then(() => (config.runOrders ?? _runRenewalOrders)(config));
    queue = next.catch(() => {});
    return next;
  };

  trigger().catch((err) => {
    config.log.error({ err }, 'letsencrypt: initial renewal tick threw unexpectedly');
  });

  const interval = setInterval(() => {
    trigger().catch((err) => {
      config.log.error({ err }, 'letsencrypt: scheduled renewal tick threw unexpectedly');
    });
  }, CHECK_INTERVAL_MS);

  return {
    triggerNow: trigger,
    stop() {
      clearInterval(interval);
    },
  };
}
