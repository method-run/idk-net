import type { FastifyBaseLogger } from 'fastify';
import type { IdentityService } from './service.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { NotificationService } from '../notification/service.js';
import { updateDuckdnsRecord } from '../net/duckdns.js';
import { detectPublicIp } from '../net/public-ip.js';
import { primaryEndpoint } from '../crypto/contact-card.js';
import { broadcastContactCard } from './broadcast-card.js';
import { computeEffectiveAddress, isAddressChange } from './effective-address.js';
import { sendAddressChangeWebhook } from './webhook-sender.js';

// Five-minute cadence balances responsiveness to IP changes against being
// polite to Duck DNS and public-IP providers (all rate-limit aggressive callers).
const CONNECTIVITY_REFRESH_MS = 5 * 60 * 1000;

const IPV4_PATTERN = /^(?:\d{1,3}\.){3}\d{1,3}$/;

export interface ConnectivityLoop {
  /** Run a refresh now, outside of the regular schedule. */
  triggerNow(): Promise<void>;
  /** Stop the background interval. */
  stop(): void;
}

/**
 * One full pass: detect public IP, refresh Duck DNS if configured, auto-update
 * the stored nodeUrl + broadcast new contact card to peers when the detected IP
 * differs from the current IP-literal endpoint. No-op for cases not under our
 * control (hostname endpoints, Duck DNS configured, no peers yet).
 *
 * @complexity O(n) where n is trusted-peer count when a broadcast fires, plus
 *             one round-trip each to public-IP provider and to Duck DNS
 */
async function refreshOnce(
  identityService: IdentityService,
  trustStoreDb: TrustStoreDb,
  log: FastifyBaseLogger,
  notificationService?: NotificationService,
): Promise<void> {
  // Step 1: detect public IP. Failure is non-fatal — log and continue with
  // the rest of the tick so a temporary outage of public-IP providers doesn't
  // block Duck DNS or the broadcast paths.
  let detectedIp: string | undefined;

  try {
    const ipResult = await detectPublicIp();
    detectedIp = ipResult.ip;
    log.debug({ ip: detectedIp, source: ipResult.source, confirmed: ipResult.confirmed }, 'connectivity: detected public IP');
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ err: message }, 'connectivity: public-IP detection failed');
  }

  await identityService.recordConnectivityCheck({ detectedIp });

  // Step 2: Duck DNS update if admin opted into it.
  const duckdnsConfig = await identityService.getDuckdnsConfig();

  if (duckdnsConfig) {
    try {
      const result = await updateDuckdnsRecord({
        hostname: duckdnsConfig.hostname,
        token: duckdnsConfig.token,
      });

      if (result.ok) {
        log.info({ hostname: duckdnsConfig.hostname }, 'connectivity: Duck DNS update succeeded');
        await identityService.recordDuckdnsCheck({ success: true });
      } else {
        log.warn({ hostname: duckdnsConfig.hostname, status: result.status }, 'connectivity: Duck DNS returned non-OK');
        await identityService.recordDuckdnsCheck({
          success: false,
          error: `Duck DNS replied: ${result.status}`,
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ hostname: duckdnsConfig.hostname, err: message }, 'connectivity: Duck DNS update failed');
      await identityService.recordDuckdnsCheck({ success: false, error: message });
    }
  }

  // Step 3: auto-update stored nodeUrl + broadcast (IP-literal endpoint case).
  await maybeAutoUpdateAndBroadcast(
    identityService,
    trustStoreDb,
    log,
    notificationService,
    duckdnsConfig,
    detectedIp,
  );

  // Step 4: fire admin webhook on effective-address changes. This runs every
  // tick (independent of the auto-update path) so admins get notified about
  // duckdns↔ip transitions even when the contact-card endpoint stays stable.
  const refreshedDuckdnsStatus = await identityService.getDuckdnsStatus();
  await maybeFireWebhook(
    identityService,
    log,
    refreshedDuckdnsStatus?.hostname ?? null,
    refreshedDuckdnsStatus?.lastSuccessAt ?? null,
    detectedIp ?? null,
  );
}

async function maybeAutoUpdateAndBroadcast(
  identityService: IdentityService,
  trustStoreDb: TrustStoreDb,
  log: FastifyBaseLogger,
  notificationService: NotificationService | undefined,
  duckdnsConfig: { hostname: string } | null,
  detectedIp: string | undefined,
): Promise<void> {
  // Skip the auto-update when:
  //   - We couldn't detect the IP this tick
  //   - Duck DNS handles the rotation (endpoint URL stays stable, DNS catches up)
  //   - The current endpoint isn't an IP literal (we can't safely modify a hostname)
  if (!detectedIp) return;
  if (duckdnsConfig) return;

  const identity = await identityService.getIdentity();

  if (!identity) return;

  const currentEndpoint = primaryEndpoint(identity.contactCard);

  if (!currentEndpoint) return;

  let currentUrl: URL;

  try {
    currentUrl = new URL(currentEndpoint);
  } catch {
    return;
  }

  if (!IPV4_PATTERN.test(currentUrl.hostname)) return;
  if (currentUrl.hostname === detectedIp) return;

  // Detected mismatch. Rewrite the host portion, preserve scheme/port/path.
  const updatedUrl = new URL(currentEndpoint);
  updatedUrl.hostname = detectedIp;
  const updatedUrlString = updatedUrl.toString().replace(/\/$/, '');

  log.info(
    { from: currentEndpoint, to: updatedUrlString },
    'connectivity: public IP changed; auto-updating nodeUrl and broadcasting',
  );

  await identityService.updateNodeUrl(updatedUrlString);
  await broadcastContactCard(identityService, trustStoreDb, log);

  // Notify the admin out-of-band — they won't be watching logs, and the IP
  // change is the kind of event they want to know about (lets them confirm
  // it was their own DHCP rotation vs. something unexpected).
  if (notificationService) {
    const result = await notificationService.sendEmail({
      subject: '[idk-net] Public IP changed — node URL updated',
      text: `Your idk-net node detected a public IP change and broadcast the new contact card to trusted peers.

Previous endpoint: ${currentEndpoint}
New endpoint:      ${updatedUrlString}

If this matches an IP change you were expecting (e.g. ISP rotation, network move), no action needed.
If not, this could indicate something unexpected — check your router and network for surprises.`,
    });

    if (!result.ok) {
      log.warn({ err: result.error }, 'connectivity: failed to send IP-change notification email');
    }
  }
}

/**
 * Fire the admin's effective-address-change webhook if one is configured AND
 * the effective address has changed since we last reported. Runs at the end
 * of each connectivity tick so it sees fresh duckdns + IP state.
 *
 * Distinct from the IP-literal auto-update path above: that one only fires
 * when the contact card's endpoint host needs rewriting. The webhook fires
 * whenever the effective address (duckdns | ip) changes, including the
 * IP→duckdns recovery case where the contact card endpoint stays stable.
 *
 * @complexity O(1) plus one HTTP round-trip when fired
 */
async function maybeFireWebhook(
  identityService: IdentityService,
  log: FastifyBaseLogger,
  duckdnsHostname: string | null,
  duckdnsLastSuccessAt: Date | null,
  detectedIp: string | null,
): Promise<void> {
  const state = await identityService.getWebhookState();

  if (!state.url) return;

  const current = computeEffectiveAddress({
    duckdnsHostname,
    duckdnsLastSuccessAt,
    detectedIp,
    now: new Date(),
  });
  const previous = state.lastAddress && state.lastKind
    ? { address: state.lastAddress, kind: state.lastKind }
    : null;

  if (!isAddressChange(previous, current)) return;
  if (!current) return; // we don't fire on known→unknown transitions; no useful payload

  log.info(
    { url: state.url, from: previous, to: current },
    'connectivity: effective address changed; firing admin webhook',
  );

  const result = await sendAddressChangeWebhook({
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
    log.warn({ err: result.error }, 'connectivity: webhook fire failed');
  }
}

/**
 * Start the unified connectivity check loop. Runs once at boot, then every
 * five minutes. The same tick is exposed via triggerNow() so admin can force
 * an out-of-band check from the Settings UI.
 *
 * @complexity O(1) — schedules an interval
 */
export function startConnectivityLoop(
  identityService: IdentityService,
  trustStoreDb: TrustStoreDb,
  log: FastifyBaseLogger,
  notificationService?: NotificationService,
): ConnectivityLoop {
  // Don't block boot on the initial tick; just log unexpected failures.
  refreshOnce(identityService, trustStoreDb, log, notificationService).catch((err) => {
    log.error({ err }, 'connectivity: initial refresh threw unexpectedly');
  });

  const interval = setInterval(() => {
    refreshOnce(identityService, trustStoreDb, log, notificationService).catch((err) => {
      log.error({ err }, 'connectivity: scheduled refresh threw unexpectedly');
    });
  }, CONNECTIVITY_REFRESH_MS);

  return {
    async triggerNow() {
      await refreshOnce(identityService, trustStoreDb, log, notificationService);
    },
    stop() {
      clearInterval(interval);
    },
  };
}
