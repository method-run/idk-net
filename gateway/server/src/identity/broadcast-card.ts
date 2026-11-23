import type { FastifyBaseLogger } from 'fastify';
import type { IdentityService } from './service.js';
import type { TrustStoreDb, TrustStorePeer } from '../db/trust-store-db.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import { primaryEndpoint } from '../crypto/contact-card.js';

const UPDATE_PATH = '/peer-rpc/contact-card-update';

// Cap so a hung peer doesn't stall the whole broadcast.
const PER_PEER_TIMEOUT_MS = 8_000;

export interface BroadcastResult {
  attempted: number;
  succeeded: number;
  failed: number;
}

/**
 * Send the node's current contact card (signed) to every trusted peer.
 * Used after the admin saves a new Public Endpoint, after Duck DNS reconfigures,
 * or any time the gateway's advertised endpoint changes. Best-effort —
 * unreachable peers are logged and counted as failures; the next successful
 * contact will catch them up via their existing trust-store record.
 *
 * @complexity O(n) where n is the number of trusted peers, plus one round-trip each
 */
export async function broadcastContactCard(
  identityService: IdentityService,
  trustStoreDb: TrustStoreDb,
  log: FastifyBaseLogger,
): Promise<BroadcastResult> {
  const identity = await identityService.getIdentity();

  if (!identity) {
    log.warn('broadcast: no identity yet, skipping');
    return { attempted: 0, succeeded: 0, failed: 0 };
  }

  const peers = await trustStoreDb.listPeers();
  // Only trusted peers get updates. Pending/blocked/failed peers either haven't
  // accepted us or we don't trust them — they don't get to know our current address.
  const targets = peers.filter((p) => p.status === 'trusted');

  if (targets.length === 0) {
    return { attempted: 0, succeeded: 0, failed: 0 };
  }

  const body = JSON.stringify({ contactCard: identity.contactCard });
  const signedHeaders = await identityService.signRequest('POST', UPDATE_PATH, body);
  // Flatten to a plain map for pinnedRequest's Record<string, string> headers parameter.
  const headers: Record<string, string> = { ...signedHeaders };

  const results = await Promise.all(
    targets.map((peer) => sendUpdateTo(peer, body, headers, log)),
  );

  const succeeded = results.filter(Boolean).length;
  const failed = results.length - succeeded;

  log.info({ attempted: targets.length, succeeded, failed }, 'broadcast: contact-card update sent');
  return { attempted: targets.length, succeeded, failed };
}

async function sendUpdateTo(
  peer: TrustStorePeer,
  body: string,
  headers: Record<string, string>,
  log: FastifyBaseLogger,
): Promise<boolean> {
  const endpoint = primaryEndpoint(peer);

  if (!endpoint) {
    log.warn({ peer: peer.hashDomain }, 'broadcast: peer has no endpoint, skipping');
    return false;
  }

  try {
    const url = new URL(`${endpoint}${UPDATE_PATH}`);
    const response = await pinnedRequest({
      url,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
      tlsFingerprint: peer.tlsFingerprint ?? undefined,
      caCertPem: peer.tlsCaCertPem ?? undefined,
      timeoutMs: PER_PEER_TIMEOUT_MS,
    });

    if (response.status < 200 || response.status >= 300) {
      log.warn({ peer: peer.hashDomain, status: response.status }, 'broadcast: peer returned non-2xx');
      return false;
    }

    return true;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    log.warn({ peer: peer.hashDomain, err: message }, 'broadcast: send to peer failed');
    return false;
  }
}
