import { FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify';
import type { TrustStoreService, UpdatePeerFields, ListPeersFilters } from '@/trust-store';
import type { PeerStatus } from '@/db/schema';

export interface PeerRoutesOptions {
  trustStore: TrustStoreService;
}

/**
 * Check if request is from an owner, return 403 if not.
 * @complexity O(1)
 */
function requireOwner(request: FastifyRequest, reply: FastifyReply): boolean {
  if (!request.isOwner) {
    reply.status(403).send({
      error: {
        code: 'OWNER_REQUIRED',
        message: 'This operation requires owner access',
      },
    });
    return false;
  }

  return true;
}

/**
 * Peer management API routes.
 * All routes require owner authentication.
 * @complexity O(trustStore methods) - delegates to service layer
 */
const peerRoutes: FastifyPluginAsync<PeerRoutesOptions> = async (app, opts) => {
  const { trustStore } = opts;

  /**
   * List all peers with optional filters.
   */
  app.get<{
    Querystring: { status?: PeerStatus; limit?: string; offset?: string };
  }>('/peers', async (request, reply) => {
    if (!requireOwner(request, reply)) return;

    const filters: ListPeersFilters = {};

    if (request.query.status) {
      filters.status = request.query.status;
    }

    if (request.query.limit) {
      filters.limit = parseInt(request.query.limit, 10);
    }

    if (request.query.offset) {
      filters.offset = parseInt(request.query.offset, 10);
    }

    const result = await trustStore.listPeers(filters);

    return {
      peers: result.peers.map((peer) => ({
        id: peer.id,
        nickname: peer.nickname,
        public_key: peer.publicKey,
        status: peer.status,
        access_policy: peer.accessPolicy,
        service_exceptions: peer.serviceExceptions,
        endpoints: peer.endpoints,
        added_at: peer.addedAt.toISOString(),
        last_seen: peer.lastSeen?.toISOString() ?? null,
      })),
      total: result.total,
    };
  });

  /**
   * Add a new peer from their contact card.
   */
  app.post<{
    Body: {
      contact_card: {
        public_key: string;
        nickname: string;
        endpoints?: string[];
        email?: string;
      };
      status?: PeerStatus;
      notes?: string;
    };
  }>('/peers', async (request, reply) => {
    if (!requireOwner(request, reply)) return;

    const { contact_card, status, notes } = request.body ?? {};

    if (!contact_card) {
      return reply.status(400).send({
        error: {
          code: 'CONTACT_CARD_REQUIRED',
          message: 'Contact card is required',
        },
      });
    }

    if (!contact_card.public_key || typeof contact_card.public_key !== 'string') {
      return reply.status(400).send({
        error: {
          code: 'INVALID_CONTACT_CARD',
          message: 'Contact card public_key is required',
        },
      });
    }

    if (!contact_card.nickname || typeof contact_card.nickname !== 'string') {
      return reply.status(400).send({
        error: {
          code: 'INVALID_CONTACT_CARD',
          message: 'Contact card nickname is required',
        },
      });
    }

    // Prevent adding new owners via this endpoint
    if (status === 'owner') {
      return reply.status(400).send({
        error: {
          code: 'INVALID_STATUS',
          message: 'Cannot add peer with owner status via this endpoint',
        },
      });
    }

    try {
      const peer = await trustStore.addPeer(
        {
          version: 1,
          nickname: contact_card.nickname,
          public_key: contact_card.public_key,
          endpoints: contact_card.endpoints ?? [],
          email: contact_card.email,
        },
        { status: status ?? 'pending', notes }
      );

      return reply.status(201).send({
        id: peer.id,
        nickname: peer.nickname,
        public_key: peer.publicKey,
        status: peer.status,
        added_at: peer.addedAt.toISOString(),
      });
    } catch (err) {
      const error = err as Error;

      if (error.message.includes('already exists')) {
        return reply.status(409).send({
          error: {
            code: 'PEER_EXISTS',
            message: 'Peer with this public key already exists',
          },
        });
      }

      throw err;
    }
  });

  /**
   * Get a specific peer by public key.
   */
  app.get<{ Params: { publicKey: string } }>('/peers/:publicKey', async (request, reply) => {
    if (!requireOwner(request, reply)) return;

    const peer = await trustStore.getPeerByPublicKey(request.params.publicKey);

    if (!peer) {
      return reply.status(404).send({
        error: {
          code: 'PEER_NOT_FOUND',
          message: 'Peer not found',
        },
      });
    }

    return {
      id: peer.id,
      nickname: peer.nickname,
      public_key: peer.publicKey,
      status: peer.status,
      access_policy: peer.accessPolicy,
      service_exceptions: peer.serviceExceptions,
      endpoints: peer.endpoints,
      email: peer.email,
      notes: peer.notes,
      allow_sharing: peer.allowSharing,
      added_at: peer.addedAt.toISOString(),
      last_seen: peer.lastSeen?.toISOString() ?? null,
    };
  });

  /**
   * Update a peer's status or permissions.
   */
  app.patch<{
    Params: { publicKey: string };
    Body: {
      status?: PeerStatus;
      access_policy?: 'allow_all' | 'allow_specific';
      service_exceptions?: string[];
      allow_sharing?: boolean;
      notes?: string;
      endpoints?: string[];
    };
  }>('/peers/:publicKey', async (request, reply) => {
    if (!requireOwner(request, reply)) return;

    const { status, access_policy, service_exceptions, allow_sharing, notes, endpoints } =
      request.body ?? {};

    // Prevent changing to owner status via this endpoint
    if (status === 'owner') {
      return reply.status(400).send({
        error: {
          code: 'INVALID_STATUS',
          message: 'Cannot set peer status to owner via this endpoint',
        },
      });
    }

    const updates: UpdatePeerFields = {};

    if (status !== undefined) updates.status = status;
    if (access_policy !== undefined) updates.accessPolicy = access_policy;
    if (service_exceptions !== undefined) updates.serviceExceptions = service_exceptions;
    if (allow_sharing !== undefined) updates.allowSharing = allow_sharing;
    if (notes !== undefined) updates.notes = notes;
    if (endpoints !== undefined) updates.endpoints = endpoints;

    const peer = await trustStore.updatePeer(request.params.publicKey, updates);

    if (!peer) {
      return reply.status(404).send({
        error: {
          code: 'PEER_NOT_FOUND',
          message: 'Peer not found',
        },
      });
    }

    return {
      id: peer.id,
      nickname: peer.nickname,
      public_key: peer.publicKey,
      status: peer.status,
      access_policy: peer.accessPolicy,
      service_exceptions: peer.serviceExceptions,
      updated: true,
    };
  });

  /**
   * Remove a peer from the trust store.
   */
  app.delete<{ Params: { publicKey: string } }>('/peers/:publicKey', async (request, reply) => {
    if (!requireOwner(request, reply)) return;

    // Check if peer exists first
    const peer = await trustStore.getPeerByPublicKey(request.params.publicKey);

    if (!peer) {
      return reply.status(404).send({
        error: {
          code: 'PEER_NOT_FOUND',
          message: 'Peer not found',
        },
      });
    }

    // Prevent deleting owner
    if (peer.status === 'owner') {
      return reply.status(400).send({
        error: {
          code: 'CANNOT_DELETE_OWNER',
          message: 'Cannot delete owner from trust store',
        },
      });
    }

    await trustStore.removePeer(request.params.publicKey);

    return { deleted: true };
  });
};

export default peerRoutes;
