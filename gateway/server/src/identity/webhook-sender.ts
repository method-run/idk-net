import type { EffectiveAddress } from './effective-address.js';

export interface WebhookPayload {
  address: string;
  kind: 'duckdns' | 'ip';
  changed_at: string;
  previous?: { address: string; kind: string };
}

export interface SendWebhookInput {
  url: string;
  current: EffectiveAddress;
  previous: { address: string; kind: string } | null;
  /** When the change was detected. Defaults to now() if omitted. */
  changedAt?: Date;
}

export interface SendWebhookResult {
  ok: boolean;
  status?: number;
  error?: string;
}

export type WebhookFetcher = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ ok: boolean; status: number; statusText: string }>;

// 10s is generous for most webhook receivers (Discord, Slack, custom servers).
// Going lower risks false negatives on slow but functional endpoints.
const WEBHOOK_TIMEOUT_MS = 10_000;

/**
 * POST a webhook payload to the admin-configured URL.
 * Used by the connectivity loop when the node's effective address changes.
 * Pluggable fetcher injected for tests; defaults to global fetch in prod.
 *
 * @complexity O(1) plus the network round-trip
 */
export async function sendAddressChangeWebhook(
  input: SendWebhookInput,
  fetcher: WebhookFetcher = _defaultFetcher,
): Promise<SendWebhookResult> {
  const payload: WebhookPayload = {
    address: input.current.address,
    kind: input.current.kind,
    changed_at: (input.changedAt ?? new Date()).toISOString(),
  };

  if (input.previous) {
    payload.previous = { address: input.previous.address, kind: input.previous.kind };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), WEBHOOK_TIMEOUT_MS);

  try {
    const response = await fetcher(input.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
    const message = (err as Error).message;

    return { ok: false, error: message.includes('abort') ? `Timed out after ${WEBHOOK_TIMEOUT_MS}ms` : message };
  } finally {
    clearTimeout(timeoutId);
  }
}

async function _defaultFetcher(url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }): Promise<{ ok: boolean; status: number; statusText: string }> {
  const response = await fetch(url, init);

  return { ok: response.ok, status: response.status, statusText: response.statusText };
}
