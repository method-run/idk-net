import type { FastifyBaseLogger } from 'fastify';
import type { IdentityService } from './service.js';
import type { SendWebhookInput, SendWebhookResult } from '../net/webhook-sender.js';
import { computeEffectiveAddress, isAddressChange } from './effective-address.js';

export type WebhookSender = (input: SendWebhookInput) => Promise<SendWebhookResult>;

export interface WebhookTickInputs {
  duckdnsHostname: string | null;
  duckdnsLastSuccessAt: Date | null;
  detectedIp: string | null;
}

/**
 * Snapshot from the current connectivity tick: extract the host portion of the
 * configured webhook URL for logs. Avoids leaking secret-bearing path/query
 * (Slack/Discord-style URLs put the auth token in the path) into log lines.
 *
 * @complexity O(1)
 */
function _safeUrlForLog(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '<unparseable>';
  }
}

/**
 * One webhook tick: compute the effective address, compare against persisted
 * cursor, fire if changed and record the outcome. Pure orchestration —
 * sender, identity I/O, and clock are all injected.
 *
 * Lives separate from the connectivity loop so it can be unit-tested without
 * spinning up the loop or its other side-effects.
 *
 * @complexity O(1) plus one HTTP round-trip when firing
 */
export async function runWebhookTick(
  identityService: IdentityService,
  log: FastifyBaseLogger,
  sendWebhook: WebhookSender,
  inputs: WebhookTickInputs,
): Promise<void> {
  const state = await identityService.getWebhookState();

  if (!state.url) return;

  const current = computeEffectiveAddress({
    duckdnsHostname: inputs.duckdnsHostname,
    duckdnsLastSuccessAt: inputs.duckdnsLastSuccessAt,
    detectedIp: inputs.detectedIp,
    now: new Date(),
  });
  const previous = state.lastAddress && state.lastKind
    ? { address: state.lastAddress, kind: state.lastKind }
    : null;

  // Skip known→unknown transitions: there's nothing useful to put in the
  // payload, and the next tick that re-detects either DuckDNS or IP will fire
  // the recovery transition.
  if (!current) return;
  if (!isAddressChange(previous, current)) return;

  log.info(
    { urlHost: _safeUrlForLog(state.url), from: previous, to: current },
    'connectivity: effective address changed; firing admin webhook',
  );

  const result = await sendWebhook({
    url: state.url,
    current,
    previous,
  });

  await identityService.recordWebhookFire({
    address: current.address,
    kind: current.kind,
    error: result.ok ? null : (result.error ?? 'unknown error'),
  });

  if (!result.ok) {
    log.warn({ urlHost: _safeUrlForLog(state.url), err: result.error }, 'connectivity: webhook fire failed');
  }
}

export const _test = { safeUrlForLog: _safeUrlForLog };
