// Keep the personal-CA certificate the doors send in step with the node's addresses, while
// the node runs. Each check signs a new leaf when the current one misses an address, has
// one the node no longer has (such as a Duck DNS name after a disconnect), or runs out soon.
// Then both doors get it at once, with no restart, and friends get the updated card.
//
// Runs after each connectivity check (every 5 minutes, and at once from "Check now" or a
// Duck DNS save), and when you save an address or disconnect Duck DNS in Settings.

import type { FastifyBaseLogger } from 'fastify';
import type { IdentityService } from '../identity/service.js';
import type { DoorCert } from './door-certs.js';

export interface ServingCertRefresher {
  /** Sign a new leaf if one is due, and swap it into the doors. Never throws. */
  refresh(): Promise<void>;
}

export interface ServingCertRefresherConfig {
  identityService: IdentityService;
  /** Ask the LAN sidecar for the LAN address now. Left out when the node has no sidecar. */
  getSidecarLanIp?: () => Promise<string | null>;
  /** The LAN address the sidecar gave at boot, kept when a later answer fails. */
  initialSidecarLanIp: string | null;
  /** Give both doors the new personal-CA certificate. */
  setDoorDefault(cert: DoorCert): void;
  /** The leaf's fingerprint is in the contact card, so friends need the new card. */
  onResigned?: () => void;
  log: FastifyBaseLogger;
}

/**
 * Create the refresher. Calls run one at a time, in order, so two checks never sign two
 * leaves at once.
 *
 * @complexity O(1) per call, plus one leaf signature when one is due
 */
export function createServingCertRefresher(config: ServingCertRefresherConfig): ServingCertRefresher {
  const { identityService, log } = config;
  // One failed sidecar answer must not drop the LAN address from the leaf, because phones
  // at home would then stop trusting the door. So keep the last address the sidecar gave.
  let lanIp = config.initialSidecarLanIp;
  let queue: Promise<void> = Promise.resolve();

  async function refreshOnce(): Promise<void> {
    try {
      lanIp = (await config.getSidecarLanIp?.()) ?? lanIp;

      if (!(await identityService.ensureServingCert({ lanIp }))) return;

      const tls = await identityService.getTlsCert();

      if (!tls) return;

      config.setDoorDefault({ cert: tls.certPem, key: tls.keyPem });
      log.info({ fingerprint: tls.fingerprint }, 'tls: signed a new personal-CA certificate for the doors');
      config.onResigned?.();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      log.warn({ err: message }, 'tls: could not sign a new personal-CA certificate');
    }
  }

  return {
    refresh() {
      queue = queue.then(refreshOnce);
      return queue;
    },
  };
}
