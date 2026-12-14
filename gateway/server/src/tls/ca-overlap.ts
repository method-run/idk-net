// The overlap after the owner replaces the CA. The public door sends the old CA's signed
// copy of the new CA until the overlap ends, so a friend or phone that trusts only the old
// CA still connects. This keeps the doors in step with the stored overlap: at boot, after
// each connectivity check, and after the owner switches, extends, or ends it in Settings.

import type { IdentityService } from '../identity/service.js';

interface Log {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface CaOverlapSync {
  /** Send the copy on the public door, or stop sending it. Ends an overlap whose end has passed. Never throws. */
  sync(): Promise<void>;
}

/**
 * Keep the public door's copy of the new CA in step with the stored overlap, and end the
 * overlap on its date. Used by the entry point and the identity routes.
 *
 * @complexity O(1) per call, plus one database read
 */
export function createCaOverlapSync(options: {
  identityService: Pick<IdentityService, 'getCaOverlap' | 'endCaOverlap'>;
  setOverlapChain: (crossSignedPem: string | null) => void;
  log: Log;
}): CaOverlapSync {
  const { identityService, setOverlapChain, log } = options;

  return {
    async sync() {
      try {
        const overlap = await identityService.getCaOverlap();

        if (overlap && overlap.endsAt.getTime() <= Date.now()) {
          await identityService.endCaOverlap();
          setOverlapChain(null);
          log.info({}, 'tls: the overlap for the old CA ended; the old CA key is deleted');
          return;
        }

        setOverlapChain(overlap?.crossSignedPem ?? null);
      } catch (err) {
        log.error({ err }, 'tls: could not check the overlap for the old CA');
      }
    },
  };
}
