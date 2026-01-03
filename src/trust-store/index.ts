/**
 * Trust store for managing known peers and their access permissions.
 *
 * This module provides the authorization database - it answers
 * "do I know this peer?" and "what can they access?"
 *
 * NOTE: This is an internal API for use by other services.
 * HTTP endpoints will be added in Epic 5 with proper owner auth.
 *
 * @module
 */

export {
  createTrustStoreService,
  type TrustStoreService,
  type AddPeerOptions,
  type ListPeersFilters,
  type ListPeersResult,
  type UpdatePeerFields,
} from './service';

// Re-export schema types for convenience
export { type TrustedPeer, type PeerStatus, type AccessPolicy } from '@/db/schema';
