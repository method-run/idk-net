import type { FastifyBaseLogger } from 'fastify';
import type { IdentityService } from './service.js';
import { updateDuckdnsRecord } from '../net/duckdns.js';

// Duck DNS recommends updating every 5 minutes; their backend caches updates
// briefly anyway, so more frequent calls don't help and would be impolite.
const DUCKDNS_REFRESH_MS = 5 * 60 * 1000;

export interface DuckdnsLoop {
  /** Trigger a refresh now, outside of the regular schedule. Used by admin "Check" button. */
  triggerNow(): Promise<void>;
  /** Stop the background interval. Called from gateway shutdown. */
  stop(): void;
}

/**
 * Run a single Duck DNS refresh: read the stored config, call the update API,
 * record the result. Returns silently if no Duck DNS config is set.
 * Used both by the boot-time tick and the periodic interval.
 *
 * @complexity O(1) plus one HTTPS round-trip when configured
 */
async function refreshOnce(identityService: IdentityService, log: FastifyBaseLogger): Promise<void> {
  const config = await identityService.getDuckdnsConfig();

  if (!config) return;

  try {
    const result = await updateDuckdnsRecord({
      hostname: config.hostname,
      token: config.token,
    });

    if (result.ok) {
      log.info({ hostname: config.hostname }, 'duckdns: update succeeded');
      await identityService.recordDuckdnsCheck({ success: true });
    } else {
      // Duck DNS returned "KO" — most commonly: invalid token or hostname.
      log.warn({ hostname: config.hostname, status: result.status }, 'duckdns: update returned non-OK');
      await identityService.recordDuckdnsCheck({
        success: false,
        error: `Duck DNS replied: ${result.status}`,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ hostname: config.hostname, err: message }, 'duckdns: update failed');
    await identityService.recordDuckdnsCheck({ success: false, error: message });
  }
}

/**
 * Start the Duck DNS refresh loop. Runs once at boot, then every 5 minutes.
 * Returns a handle the gateway can use to trigger an out-of-band refresh
 * (admin "Check now" button) or stop the loop on shutdown.
 *
 * @complexity O(1) — sets up an interval; refresh cost is O(1) + a round-trip
 */
export function startDuckdnsLoop(identityService: IdentityService, log: FastifyBaseLogger): DuckdnsLoop {
  // Boot-time tick — don't block startup on it; fire-and-log.
  refreshOnce(identityService, log).catch((err) => {
    log.error({ err }, 'duckdns: initial refresh threw unexpectedly');
  });

  const interval = setInterval(() => {
    refreshOnce(identityService, log).catch((err) => {
      log.error({ err }, 'duckdns: scheduled refresh threw unexpectedly');
    });
  }, DUCKDNS_REFRESH_MS);

  return {
    async triggerNow() {
      await refreshOnce(identityService, log);
    },
    stop() {
      clearInterval(interval);
    },
  };
}
