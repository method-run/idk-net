import type { FastifyBaseLogger } from 'fastify';
import { primaryEndpoint, validateContactCard, type ContactCard } from '../crypto/contact-card.js';
import { pinnedRequest } from '../net/pinned-fetch.js';
import type { PeerStatus, TrustStoreDb, TrustStorePeer } from '../db/trust-store-db.js';
import type { IdentityService } from '../identity/service.js';

// Sending an invite to a friend's node. The Peers page and the road screen both
// invite a friend, so both routes call inviteFriend here, and the two can not drift.

const INVITE_PATH = '/peer-rpc/invite';

/** The refusal when you try to invite your own node, for example by scanning your own code. */
export const OWN_CARD_ERROR = "That is your own node's contact card";

type InviteStatus = Extract<PeerStatus, 'invited' | 'trusted' | 'invite_failed'>;

interface SignedPeerRpcOptions {
  identityService: IdentityService;
  endpoint: string;
  path: string;
  /** Already-stringified JSON body, exactly as it will be signed and sent. */
  body: string;
  /** Peer's TLS cert SHA-256 fingerprint. When set on an HTTPS endpoint, the request pins it. */
  tlsFingerprint?: string;
  /** Peer's personal CA cert (PEM). Preferred over tlsFingerprint (rotation-proof). */
  caCertPem?: string;
  /** Peer's hash domain: the call asks for `<hash>.idknet` by name. */
  hashDomain?: string;
  log: FastifyBaseLogger;
}

/**
 * Sign and send a peer-RPC request, returning the response status and raw body.
 * Centralizes the sign + pin + log pattern used by invite and accept-back.
 * Used by `sendInvite` and the accept-back block inside POST /peers/:id/accept.
 *
 * @complexity O(1) plus network round-trip and response body size
 */
export async function sendSignedPeerRpc(options: SignedPeerRpcOptions): Promise<{ status: number; body: string }> {
  const { identityService, endpoint, path, body, tlsFingerprint, caCertPem, hashDomain, log } = options;
  const headers = await identityService.signRequest('POST', path, body);
  const url = new URL(`${endpoint}${path}`);

  try {
    return await pinnedRequest({
      url,
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body,
      tlsFingerprint,
      caCertPem,
      hashDomain,
    });
  } catch (err) {
    log.warn({ endpoint, path, err }, 'signed peer-RPC failed');
    throw err;
  }
}

/**
 * Send a signed invite to a peer's endpoint and return the resulting status.
 * Returns 'trusted' if the peer already accepted (mutual flag), 'invited' on
 * success, or 'invite_failed' on network/identity errors.
 * Used by POST /peers and POST /peers/:id/retry.
 *
 * @complexity O(1) plus network round-trip
 */
export async function sendInvite(
  identityService: IdentityService,
  endpoint: string | undefined,
  log: FastifyBaseLogger,
  note?: string,
  /** Peer's TLS cert SHA-256 fingerprint. When set on an HTTPS endpoint, the request pins it. */
  tlsFingerprint?: string,
  /** Peer's personal CA cert (PEM). Preferred over tlsFingerprint (rotation-proof). */
  caCertPem?: string,
  /** Peer's hash domain: the call asks for `<hash>.idknet` by name. */
  hashDomain?: string,
): Promise<InviteStatus> {
  if (!endpoint) return 'invite_failed';

  const identity = await identityService.getIdentity();

  if (!identity) return 'invite_failed';

  const bodyObj: { contactCard: typeof identity.contactCard; note?: string } = {
    contactCard: identity.contactCard,
  };

  if (note) {
    bodyObj.note = note;
  }

  try {
    const result = await sendSignedPeerRpc({
      identityService,
      endpoint,
      path: INVITE_PATH,
      body: JSON.stringify(bodyObj),
      tlsFingerprint,
      caCertPem,
      hashDomain,
      log,
    });

    if (result.status < 200 || result.status >= 300) {
      log.warn({ endpoint, status: result.status }, 'invite returned non-2xx');
      return 'invite_failed';
    }

    let resBody: { ok: boolean; mutual?: boolean };

    try {
      resBody = JSON.parse(result.body) as { ok: boolean; mutual?: boolean };
    } catch {
      log.warn({ endpoint, bodyPreview: result.body.slice(0, 200) }, 'invite response is not valid JSON');
      return 'invite_failed';
    }

    // Remote peer already accepted — connection is mutually trusted
    if (resBody.mutual) return 'trusted';

    return 'invited';
  } catch {
    // Error already logged by sendSignedPeerRpc
    return 'invite_failed';
  }
}

export interface InviteFriendDeps {
  identityService: IdentityService;
  trustStoreDb: TrustStoreDb;
  log: FastifyBaseLogger;
}

/** The HTTP reply for an invite: the saved friend, or why the card was refused. */
export type InviteFriendResult =
  { statusCode: 201; body: TrustStorePeer } | { statusCode: 400 | 409; body: { error: string; details?: string[] } };

/**
 * Invite a friend from their contact card: check the card, send the invite to their
 * node, and save them with the result (invited, trusted if they already accepted, or
 * invite_failed so you can retry). Used by POST /peers on the dashboard and by the
 * road screen's POST /device-rpc/peer-invite.
 *
 * @complexity O(1) plus one network round trip
 */
export async function inviteFriend(
  deps: InviteFriendDeps,
  contactCard: unknown,
  note?: string,
): Promise<InviteFriendResult> {
  const errors = validateContactCard(contactCard);

  if (errors.length > 0) {
    return { statusCode: 400, body: { error: 'Invalid contact card', details: errors } };
  }

  const card = contactCard as ContactCard;
  const own = await deps.identityService.getIdentity();

  // Your own node would accept its own invite as a friend asking to connect, and then
  // the save below would collide with it. Refuse before anything is sent.
  if (own && own.publicKey === card.public_key) {
    return { statusCode: 400, body: { error: OWN_CARD_ERROR } };
  }

  const existing = await deps.trustStoreDb.getPeerByPublicKey(card.public_key);

  if (existing) {
    return { statusCode: 409, body: { error: 'Peer with this public key already exists' } };
  }

  const status = await sendInvite(
    deps.identityService,
    primaryEndpoint(card),
    deps.log,
    note,
    card.tls_fingerprint,
    card.tls_ca,
    card.hash_domain,
  );

  const peer = await deps.trustStoreDb.addPeer({
    nickname: card.nickname,
    publicKey: card.public_key,
    hashDomain: card.hash_domain,
    endpoints: card.endpoints,
    tlsFingerprint: card.tls_fingerprint ?? null,
    tlsCaCertPem: card.tls_ca ?? null,
    status,
    notes: note ?? null,
  });

  return { statusCode: 201, body: peer };
}
