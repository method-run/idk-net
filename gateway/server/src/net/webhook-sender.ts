import type { EffectiveAddress, StoredEffectiveAddress } from '../identity/effective-address.js';
import { validateWebhookUrl } from './url-safety.js';

/** Payload version. Bump when the JSON shape changes incompatibly. 2 added `event`. */
export const WEBHOOK_PAYLOAD_VERSION = 2;

/**
 * JSON payload posted to the admin's webhook URL when the effective address changes.
 * `test: true` distinguishes admin-triggered test fires from real events so
 * receivers can route or ignore tests without parsing other fields.
 */
export interface WebhookPayload {
  v: typeof WEBHOOK_PAYLOAD_VERSION;
  event: 'address_changed';
  address: string;
  kind: EffectiveAddress['kind'];
  changed_at: string;
  previous?: { address: string; kind: string };
  test?: true;
}

/** JSON payload posted when the renewal of a stored Let's Encrypt certificate starts to fail. */
export interface RenewalFailedPayload {
  v: typeof WEBHOOK_PAYLOAD_VERSION;
  event: 'letsencrypt_renewal_failed';
  /** When the current certificate stops working. */
  not_after: string;
  error: string;
  failed_at: string;
  /**
   * Which certificate: `duckdns_names` (the Duck DNS name and the admin name) or
   * `app_names` (the wildcard for your apps' public names).
   */
  certificate: RenewalCertificate;
}

/** Which Let's Encrypt certificate a renewal is for. */
export type RenewalCertificate = 'duckdns_names' | 'app_names';

export interface SendWebhookInput {
  url: string;
  current: EffectiveAddress;
  previous: StoredEffectiveAddress | null;
  /** Injected for tests; defaults to now() in prod. */
  changedAt?: Date;
  /** True for admin-triggered test fires; receivers can use it to ignore tests. */
  test?: boolean;
}

export interface SendWebhookResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export interface WebhookFetcherInit {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

export interface WebhookFetcherResponse {
  ok: boolean;
  status: number;
  statusText: string;
}

export type WebhookFetcher = (url: string, init: WebhookFetcherInit) => Promise<WebhookFetcherResponse>;

// 10s covers most webhook receivers (Discord, Slack, custom servers) without
// letting a slow receiver tie up the connectivity loop for too long.
const WEBHOOK_TIMEOUT_MS = 10_000;

// User-Agent lets receivers identify the source and tune their rate limits.
// Version bumps require a manual update here; the cost of slightly stale text
// is lower than the cost of importing package.json at runtime.
const USER_AGENT = 'idk-net/0.0.1 (+https://github.com/method-run/idk-net)';

/**
 * POST a webhook payload to the admin-configured URL.
 * Re-validates the URL at fire time (defense against DNS rebinding between
 * configuration and dispatch) and rejects unsafe targets before any network
 * traffic. Used by the connectivity loop on effective-address changes and by
 * IdentityService#testWebhook for admin-triggered test fires.
 *
 * @complexity O(1) plus the network round-trip
 */
export async function sendAddressChangeWebhook(
  input: SendWebhookInput,
  fetcher: WebhookFetcher = defaultFetcher,
): Promise<SendWebhookResult> {
  const validation = validateWebhookUrl(input.url);

  if (!validation.ok) {
    return { ok: false, error: `Refusing to fire: ${validation.reason}` };
  }

  const payload: WebhookPayload = {
    v: WEBHOOK_PAYLOAD_VERSION,
    event: 'address_changed',
    address: input.current.address,
    kind: input.current.kind,
    changed_at: (input.changedAt ?? new Date()).toISOString(),
  };

  if (input.previous) {
    payload.previous = { address: input.previous.address, kind: input.previous.kind };
  }

  if (input.test) {
    payload.test = true;
  }

  return _postWebhook(validation.url.toString(), payload, fetcher);
}

export interface SendRenewalFailedInput {
  url: string;
  notAfter: Date;
  error: string;
  /** Left out: the certificate for the Duck DNS names. */
  certificate?: RenewalCertificate;
  /** Injected for tests; defaults to now() in prod. */
  failedAt?: Date;
}

/**
 * POST a renewal-failure payload to the admin-configured URL, with the same URL checks
 * as the address-change webhook. Used by the Let's Encrypt renewal loop when the renewal
 * of a stored certificate starts to fail.
 *
 * @complexity O(1) plus the network round-trip
 */
export async function sendRenewalFailedWebhook(
  input: SendRenewalFailedInput,
  fetcher: WebhookFetcher = defaultFetcher,
): Promise<SendWebhookResult> {
  const validation = validateWebhookUrl(input.url);

  if (!validation.ok) {
    return { ok: false, error: `Refusing to fire: ${validation.reason}` };
  }

  const payload: RenewalFailedPayload = {
    v: WEBHOOK_PAYLOAD_VERSION,
    event: 'letsencrypt_renewal_failed',
    not_after: input.notAfter.toISOString(),
    error: input.error,
    failed_at: (input.failedAt ?? new Date()).toISOString(),
    certificate: input.certificate ?? 'duckdns_names',
  };

  return _postWebhook(validation.url.toString(), payload, fetcher);
}

// POST one payload with a timeout, and turn every failure into a result. Never throws.
async function _postWebhook(
  url: string,
  payload: WebhookPayload | RenewalFailedPayload,
  fetcher: WebhookFetcher,
): Promise<SendWebhookResult> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

  try {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'User-Agent': USER_AGENT },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        status: response.status,
        error: `Webhook returned ${response.status} ${response.statusText}`,
      };
    }

    return { ok: true, status: response.status };
  } catch (err) {
    // Node's AbortError has name === 'AbortError'; checking the message is fragile
    // (text wording is not part of the API contract).
    if ((err as Error).name === 'AbortError' || controller.signal.aborted) {
      return { ok: false, error: `Timed out after ${WEBHOOK_TIMEOUT_MS}ms` };
    }

    return { ok: false, error: (err as Error).message };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function defaultFetcher(url: string, init: WebhookFetcherInit): Promise<WebhookFetcherResponse> {
  // redirect: 'error' rejects instead of following redirects. validateWebhookUrl
  // only vetted the initial URL, so a benign-looking receiver that 302s to a cloud
  // metadata endpoint (169.254.169.254/...) would otherwise be an SSRF. A real
  // webhook target responds directly; it doesn't bounce us elsewhere. The rejection
  // is caught by sendAddressChangeWebhook and reported as a fire failure.
  // NOTE: this does not close DNS-rebinding (a hostname re-resolving to a private
  // IP between validation and connect) — that needs resolve-then-pin-IP, tracked as
  // a follow-up in docs/reviews/2026-07-02-01-review-synthesis.md (A7).
  const response = await fetch(url, { ...init, redirect: 'error' });

  return { ok: response.ok, status: response.status, statusText: response.statusText };
}
