import type { FastifyBaseLogger } from 'fastify';
import type { IdentityService } from './service.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { NotificationService } from '../notification/service.js';
import { updateDuckdnsRecord } from '../net/duckdns.js';
import { detectPublicIp } from '../net/public-ip.js';
import { primaryEndpoint } from '../crypto/contact-card.js';
import { broadcastContactCard } from './broadcast-card.js';
import { sendAddressChangeWebhook } from '../net/webhook-sender.js';
import { runWebhookTick } from './webhook-tick.js';
import { CONNECTIVITY_REFRESH_MS } from './connectivity-loop-constants.js';

const IPV4_PATTERN = /^(?:\d{1,3}\.){3}\d{1,3}$/;

/** Ask for the host's LAN address now. Returns null when it is not known. */
export type LanIpSource = () => Promise<string | null>;

export interface ConnectivityLoopOptions {
  notificationService?: NotificationService;
  /** Where the admin name gets the LAN address. Without it, the admin name records an error. */
  getLanIp?: LanIpSource;
  /** Runs after each check, when the addresses may have changed. Must not throw. */
  afterCheck?: () => Promise<void>;
}

export interface ConnectivityLoop {
  /**
   * Run a refresh now, outside of the regular schedule. The synchronous parts
   * (IP detect, Duck DNS update, IP-literal auto-update + broadcast) complete
   * before resolving; the admin webhook fire is dispatched but NOT awaited so
   * a slow webhook receiver can't tarpit admin Settings UI actions that call
   * triggerNow.
   */
  triggerNow(): Promise<void>;
  /** Stop the background interval. */
  stop(): void;
}

interface DuckdnsTickResult {
  /** Hostname currently configured, or null when DuckDNS isn't set up. */
  hostname: string | null;
  /** Set when *this tick's* DuckDNS update succeeded; null otherwise. */
  lastSuccessAt: Date | null;
}

/**
 * One full pass: detect public IP, refresh Duck DNS if configured, auto-update
 * the stored nodeUrl + broadcast new contact card to peers when the IP changed
 * (IP-literal endpoint case), and fire the admin webhook on effective-address
 * changes. The webhook fire is the only step that may resolve asynchronously
 * relative to the rest of the tick (see {@link ConnectivityLoop.triggerNow}).
 *
 * @complexity O(n) where n is trusted-peer count when a broadcast fires, plus
 *             one round-trip each to public-IP provider, Duck DNS, and webhook
 */
async function refreshOnce(
  identityService: IdentityService,
  trustStoreDb: TrustStoreDb,
  log: FastifyBaseLogger,
  options: ConnectivityLoopOptions,
): Promise<void> {
  const { notificationService, getLanIp } = options;

  // Step 1: detect public IP. Failure is non-fatal — log and continue with
  // the rest of the tick so a temporary outage of public-IP providers doesn't
  // block Duck DNS or the broadcast paths.
  let detectedIp: string | undefined;

  try {
    const ipResult = await detectPublicIp();
    detectedIp = ipResult.ip;
    log.debug(
      { ip: detectedIp, source: ipResult.source, confirmed: ipResult.confirmed },
      'connectivity: detected public IP',
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ err: message }, 'connectivity: public-IP detection failed');
  }

  await identityService.recordConnectivityCheck({ detectedIp });

  // Step 2: Duck DNS update if admin opted into it.
  const duckdnsConfig = await identityService.getDuckdnsConfig();
  const duckdnsResult = await maybeUpdateDuckdns(identityService, log, duckdnsConfig);
  await maybeUpdateDuckdnsAdmin(identityService, log, duckdnsConfig, getLanIp);

  // Step 3: auto-update stored nodeUrl + broadcast (IP-literal endpoint case).
  await maybeAutoUpdateAndBroadcast(identityService, trustStoreDb, log, notificationService, duckdnsConfig, detectedIp);

  // Step 3b: the addresses may have changed, so the doors' certificate may need them.
  await options.afterCheck?.();

  // Step 4: fire admin webhook on effective-address change. Dispatched without
  // awaiting so a slow webhook can't block admin Settings UI actions that
  // invoke triggerNow (e.g. "Check now" buttons). The fire-and-log pattern
  // matches how broadcasts are kicked off elsewhere — errors land in the log.
  void runWebhookTick(identityService, log, sendAddressChangeWebhook, {
    duckdnsHostname: duckdnsResult.hostname,
    duckdnsLastSuccessAt: duckdnsResult.lastSuccessAt,
    detectedIp: detectedIp ?? null,
  }).catch((err) => {
    log.error({ err }, 'connectivity: webhook tick threw unexpectedly');
  });
}

/**
 * Update Duck DNS if configured and record the result. Returns the inputs
 * downstream steps need: the configured hostname (null when not configured)
 * and the success timestamp from *this tick* (null on failure). Both fields
 * come from this tick's local state so the rest of the loop sees a consistent
 * snapshot without re-reading the DB.
 *
 * @complexity O(1) plus one round-trip to Duck DNS when configured
 */
async function maybeUpdateDuckdns(
  identityService: IdentityService,
  log: FastifyBaseLogger,
  duckdnsConfig: { hostname: string; token: string } | null,
): Promise<DuckdnsTickResult> {
  if (!duckdnsConfig) {
    return { hostname: null, lastSuccessAt: null };
  }

  try {
    const result = await updateDuckdnsRecord({
      hostname: duckdnsConfig.hostname,
      token: duckdnsConfig.token,
    });

    if (result.ok) {
      log.info({ hostname: duckdnsConfig.hostname }, 'connectivity: Duck DNS update succeeded');
      await identityService.recordDuckdnsCheck({ success: true });
      return { hostname: duckdnsConfig.hostname, lastSuccessAt: new Date() };
    }

    log.warn({ hostname: duckdnsConfig.hostname, status: result.status }, 'connectivity: Duck DNS returned non-OK');
    await identityService.recordDuckdnsCheck({
      success: false,
      error: `Duck DNS replied: ${result.status}`,
    });

    return { hostname: duckdnsConfig.hostname, lastSuccessAt: await readPriorDuckdnsSuccess(identityService) };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ hostname: duckdnsConfig.hostname, err: message }, 'connectivity: Duck DNS update failed');
    await identityService.recordDuckdnsCheck({ success: false, error: message });

    return { hostname: duckdnsConfig.hostname, lastSuccessAt: await readPriorDuckdnsSuccess(identityService) };
  }
}

/**
 * Point the admin name at the host's LAN address, when a admin name is set. Asks for the LAN
 * address at each check, so the name follows the address when the router gives a new one.
 * Records the address or the error for the Settings page. Never throws.
 *
 * @complexity O(1) plus one round-trip each to the LAN sidecar and Duck DNS
 */
async function maybeUpdateDuckdnsAdmin(
  identityService: IdentityService,
  log: FastifyBaseLogger,
  duckdnsConfig: { adminHostname?: string | null; token: string } | null,
  getLanIp: LanIpSource | undefined,
): Promise<void> {
  const hostname = duckdnsConfig?.adminHostname;

  if (!duckdnsConfig || !hostname) return;

  try {
    const ip = getLanIp ? await getLanIp() : null;

    if (!ip) {
      await identityService.recordDuckdnsAdminCheck({
        success: false,
        error:
          'The node does not know its LAN address. Run the LAN sidecar, or put the address in IDK_CERT_EXTRA_SANS.',
      });
      return;
    }

    const result = await updateDuckdnsRecord({ hostname, token: duckdnsConfig.token, ip });

    if (result.ok) {
      log.info({ hostname, ip }, 'connectivity: Duck DNS admin name update succeeded');
      await identityService.recordDuckdnsAdminCheck({ success: true, ip });
      return;
    }

    log.warn({ hostname, status: result.status }, 'connectivity: Duck DNS admin name update returned non-OK');
    await identityService.recordDuckdnsAdminCheck({ success: false, error: `Duck DNS replied: ${result.status}` });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ hostname, err: message }, 'connectivity: Duck DNS admin name update failed');
    await identityService.recordDuckdnsAdminCheck({ success: false, error: message });
  }
}

/**
 * Read the prior DuckDNS success timestamp from the DB for the failure path.
 * Lets the webhook tick decide if a brief DuckDNS API failure is still inside
 * the freshness window (no fallback needed) or outside it (fallback to IP).
 *
 * @complexity O(1) DB read
 */
async function readPriorDuckdnsSuccess(identityService: IdentityService): Promise<Date | null> {
  const status = await identityService.getDuckdnsStatus();

  return status?.lastSuccessAt ?? null;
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
  options: ConnectivityLoopOptions = {},
): ConnectivityLoop {
  // Don't block boot on the initial tick; just log unexpected failures.
  refreshOnce(identityService, trustStoreDb, log, options).catch((err) => {
    log.error({ err }, 'connectivity: initial refresh threw unexpectedly');
  });

  const interval = setInterval(() => {
    refreshOnce(identityService, trustStoreDb, log, options).catch((err) => {
      log.error({ err }, 'connectivity: scheduled refresh threw unexpectedly');
    });
  }, CONNECTIVITY_REFRESH_MS);

  return {
    async triggerNow() {
      await refreshOnce(identityService, trustStoreDb, log, options);
    },
    stop() {
      clearInterval(interval);
    },
  };
}

// Implementation details exposed for unit testing
export const _test = { maybeUpdateDuckdnsAdmin };
