import type { TrustStoreDb, TrustStorePeer } from './trust-store-db.js';

/**
 * Create an in-memory TrustStoreDb for testing.
 * Provides the full TrustStoreDb interface backed by a simple array.
 * Used by trust-store, peer-rpc, and app integration tests.
 *
 * @complexity O(n) for list/find operations
 */
export function createMockTrustStoreDb(): TrustStoreDb & { _peers: TrustStorePeer[] } {
  const peers: TrustStorePeer[] = [];
  return {
    _peers: peers,
    async listPeers() {
      return [...peers].sort((a, b) => b.addedAt.getTime() - a.addedAt.getTime());
    },
    async addPeer(data) {
      const peer: TrustStorePeer = {
        id: crypto.randomUUID(),
        nickname: data.nickname,
        publicKey: data.publicKey,
        hashDomain: data.hashDomain ?? '',
        endpoints: data.endpoints,
        tlsFingerprint: data.tlsFingerprint ?? null,
        tlsCaCertPem: data.tlsCaCertPem ?? null,
        status: data.status ?? 'trusted',
        notes: data.notes ?? null,
        addedAt: new Date(),
        lastSeen: null,
      };
      peers.push(peer);
      return peer;
    },
    async updatePeer(id, data) {
      const peer = peers.find((p) => p.id === id);

      if (!peer) return null;

      if (data.status !== undefined) peer.status = data.status;
      if (data.nickname !== undefined) peer.nickname = data.nickname;
      if (data.notes !== undefined) peer.notes = data.notes;
      if (data.endpoints !== undefined) peer.endpoints = data.endpoints;
      if (data.tlsFingerprint !== undefined) peer.tlsFingerprint = data.tlsFingerprint;
      if (data.tlsCaCertPem !== undefined) peer.tlsCaCertPem = data.tlsCaCertPem;

      return peer;
    },
    async removePeer(id) {
      const idx = peers.findIndex((p) => p.id === id);

      if (idx === -1) return false;

      peers.splice(idx, 1);
      return true;
    },
    async getPeerById(id) {
      return peers.find((p) => p.id === id) ?? null;
    },
    async getPeerByPublicKey(publicKey) {
      return peers.find((p) => p.publicKey === publicKey) ?? null;
    },
    async getPeerByHashDomain(hashDomain) {
      return peers.find((p) => p.hashDomain === hashDomain) ?? null;
    },
  };
}
