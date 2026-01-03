import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import { createTrustStoreService, _test, type TrustStoreService } from './service';
import { initDatabase, closeDatabase, getDatabase, resetDatabaseState } from '@/db/client';
import { trustedPeers } from '@/db/schema';
import type { ContactCard } from '@/identity/contact-card';

const { checkAccessPolicy } = _test;

// Skip if no DATABASE_URL (unit test environment)
const DATABASE_URL = process.env.DATABASE_URL;
const describeDb = DATABASE_URL ? describe : describe.skip;

function createTestContactCard(overrides: Partial<ContactCard> = {}): ContactCard {
  return {
    version: 1,
    nickname: 'test-peer',
    public_key: `ed25519:${Buffer.from(Math.random().toString()).toString('base64')}`,
    endpoints: ['192.168.1.100:8080'],
    ...overrides,
  };
}

describeDb('TrustStoreService (requires database)', () => {
  let service: TrustStoreService;

  beforeAll(async () => {
    resetDatabaseState();
    initDatabase({ connectionString: DATABASE_URL! });
  });

  beforeEach(async () => {
    const db = getDatabase();
    await db.delete(trustedPeers);
    service = createTrustStoreService(db);
  });

  afterAll(async () => {
    await closeDatabase();
  });

  describe('addPeer', () => {
    it('adds peer from contact card object', async () => {
      const card = createTestContactCard({ nickname: 'alice' });
      const peer = await service.addPeer(card);

      expect(peer.nickname).toBe('alice');
      expect(peer.publicKey).toBe(card.public_key);
      expect(peer.endpoints).toEqual(card.endpoints);
      expect(peer.status).toBe('pending');
      expect(peer.accessPolicy).toBe('allow_all');
    });

    it('adds peer from JSON string', async () => {
      const card = createTestContactCard({ nickname: 'bob' });
      const json = JSON.stringify(card);
      const peer = await service.addPeer(json);

      expect(peer.nickname).toBe('bob');
      expect(peer.publicKey).toBe(card.public_key);
    });

    it('respects provided options', async () => {
      const card = createTestContactCard();
      const peer = await service.addPeer(card, {
        status: 'trusted',
        accessPolicy: 'allow_specific',
        notes: 'Test peer',
      });

      expect(peer.status).toBe('trusted');
      expect(peer.accessPolicy).toBe('allow_specific');
      expect(peer.notes).toBe('Test peer');
    });

    it('includes optional contact card fields', async () => {
      const card = createTestContactCard({ email: 'alice@example.com' });
      const peer = await service.addPeer(card);

      expect(peer.email).toBe('alice@example.com');
    });

    it('throws on duplicate public key', async () => {
      const card = createTestContactCard();
      await service.addPeer(card);

      await expect(service.addPeer(card)).rejects.toThrow('already exists');
    });

    it('throws on invalid JSON contact card', async () => {
      await expect(service.addPeer('not valid json')).rejects.toThrow();
    });
  });

  describe('getPeerByPublicKey', () => {
    it('returns peer when found', async () => {
      const card = createTestContactCard({ nickname: 'found-peer' });
      await service.addPeer(card);

      const peer = await service.getPeerByPublicKey(card.public_key);

      expect(peer).not.toBeNull();
      expect(peer!.nickname).toBe('found-peer');
    });

    it('returns null when not found', async () => {
      const peer = await service.getPeerByPublicKey('ed25519:nonexistent');

      expect(peer).toBeNull();
    });
  });

  describe('listPeers', () => {
    beforeEach(async () => {
      // Add test peers with different statuses
      await service.addPeer(createTestContactCard({ nickname: 'pending1' }));
      await service.addPeer(createTestContactCard({ nickname: 'pending2' }));
      await service.addPeer(createTestContactCard({ nickname: 'trusted1' }), {
        status: 'trusted',
      });
      await service.addPeer(createTestContactCard({ nickname: 'blocked1' }), {
        status: 'blocked',
      });
    });

    it('returns all peers when no filter', async () => {
      const result = await service.listPeers();

      expect(result.peers).toHaveLength(4);
      expect(result.total).toBe(4);
    });

    it('filters by status', async () => {
      const pending = await service.listPeers({ status: 'pending' });
      const trusted = await service.listPeers({ status: 'trusted' });
      const blocked = await service.listPeers({ status: 'blocked' });

      expect(pending.peers).toHaveLength(2);
      expect(pending.total).toBe(2);
      expect(trusted.peers).toHaveLength(1);
      expect(blocked.peers).toHaveLength(1);
    });

    it('respects pagination', async () => {
      const page1 = await service.listPeers({ limit: 2, offset: 0 });
      const page2 = await service.listPeers({ limit: 2, offset: 2 });

      expect(page1.peers).toHaveLength(2);
      expect(page1.total).toBe(4);
      expect(page2.peers).toHaveLength(2);
      expect(page2.total).toBe(4);
    });

    it('returns empty array when no matches', async () => {
      const db = getDatabase();
      await db.delete(trustedPeers);

      const result = await service.listPeers();

      expect(result.peers).toHaveLength(0);
      expect(result.total).toBe(0);
    });
  });

  describe('updatePeer', () => {
    it('updates status', async () => {
      const card = createTestContactCard();
      await service.addPeer(card);

      const updated = await service.updatePeer(card.public_key, { status: 'trusted' });

      expect(updated).not.toBeNull();
      expect(updated!.status).toBe('trusted');
    });

    it('updates access policy', async () => {
      const card = createTestContactCard();
      await service.addPeer(card);

      const updated = await service.updatePeer(card.public_key, {
        accessPolicy: 'allow_specific',
      });

      expect(updated!.accessPolicy).toBe('allow_specific');
    });

    it('updates service exceptions', async () => {
      const card = createTestContactCard();
      await service.addPeer(card);

      const updated = await service.updatePeer(card.public_key, {
        serviceExceptions: ['guestbook', 'files'],
      });

      expect(updated!.serviceExceptions).toEqual(['guestbook', 'files']);
    });

    it('updates multiple fields at once', async () => {
      const card = createTestContactCard();
      await service.addPeer(card);

      const updated = await service.updatePeer(card.public_key, {
        status: 'trusted',
        notes: 'Updated notes',
        allowSharing: false,
      });

      expect(updated!.status).toBe('trusted');
      expect(updated!.notes).toBe('Updated notes');
      expect(updated!.allowSharing).toBe(false);
    });

    it('returns null for nonexistent peer', async () => {
      const updated = await service.updatePeer('ed25519:nonexistent', {
        status: 'trusted',
      });

      expect(updated).toBeNull();
    });

    it('returns current state when no updates provided', async () => {
      const card = createTestContactCard();
      const original = await service.addPeer(card);

      const updated = await service.updatePeer(card.public_key, {});

      expect(updated!.id).toBe(original.id);
    });
  });

  describe('removePeer', () => {
    it('removes existing peer', async () => {
      const card = createTestContactCard();
      await service.addPeer(card);

      const result = await service.removePeer(card.public_key);

      expect(result).toBe(true);

      const peer = await service.getPeerByPublicKey(card.public_key);
      expect(peer).toBeNull();
    });

    it('returns true for nonexistent peer (idempotent)', async () => {
      const result = await service.removePeer('ed25519:nonexistent');

      expect(result).toBe(true);
    });
  });

  describe('canAccessService', () => {
    it('returns false for unknown peer', async () => {
      const canAccess = await service.canAccessService('ed25519:unknown', 'guestbook');

      expect(canAccess).toBe(false);
    });

    it('returns false for pending peer', async () => {
      const card = createTestContactCard();
      await service.addPeer(card, { status: 'pending' });

      const canAccess = await service.canAccessService(card.public_key, 'guestbook');

      expect(canAccess).toBe(false);
    });

    it('returns false for blocked peer', async () => {
      const card = createTestContactCard();
      await service.addPeer(card, { status: 'blocked' });

      const canAccess = await service.canAccessService(card.public_key, 'guestbook');

      expect(canAccess).toBe(false);
    });

    describe('allow_all policy', () => {
      it('allows access with no exceptions', async () => {
        const card = createTestContactCard();
        await service.addPeer(card, { status: 'trusted', accessPolicy: 'allow_all' });

        expect(await service.canAccessService(card.public_key, 'guestbook')).toBe(true);
        expect(await service.canAccessService(card.public_key, 'files')).toBe(true);
      });

      it('denies access to excepted services', async () => {
        const card = createTestContactCard();
        await service.addPeer(card, { status: 'trusted', accessPolicy: 'allow_all' });
        await service.updatePeer(card.public_key, {
          serviceExceptions: ['files'],
        });

        expect(await service.canAccessService(card.public_key, 'guestbook')).toBe(true);
        expect(await service.canAccessService(card.public_key, 'files')).toBe(false);
      });
    });

    describe('allow_specific policy', () => {
      it('denies access with no exceptions', async () => {
        const card = createTestContactCard();
        await service.addPeer(card, { status: 'trusted', accessPolicy: 'allow_specific' });

        expect(await service.canAccessService(card.public_key, 'guestbook')).toBe(false);
        expect(await service.canAccessService(card.public_key, 'files')).toBe(false);
      });

      it('allows access only to excepted services', async () => {
        const card = createTestContactCard();
        await service.addPeer(card, { status: 'trusted', accessPolicy: 'allow_specific' });
        await service.updatePeer(card.public_key, {
          serviceExceptions: ['guestbook'],
        });

        expect(await service.canAccessService(card.public_key, 'guestbook')).toBe(true);
        expect(await service.canAccessService(card.public_key, 'files')).toBe(false);
      });
    });
  });

  describe('updateLastSeen', () => {
    it('updates the last_seen timestamp', async () => {
      const card = createTestContactCard();
      await service.addPeer(card);

      // Initial state - no last_seen
      let peer = await service.getPeerByPublicKey(card.public_key);
      expect(peer!.lastSeen).toBeNull();

      // Update last seen
      await service.updateLastSeen(card.public_key);

      peer = await service.getPeerByPublicKey(card.public_key);
      expect(peer!.lastSeen).not.toBeNull();
      expect(peer!.lastSeen).toBeInstanceOf(Date);
    });
  });
});

// Unit tests that don't require database
describe('TrustStoreService (unit tests)', () => {
  it('module exports expected interface', async () => {
    const { createTrustStoreService } = await import('./service');
    expect(typeof createTrustStoreService).toBe('function');
  });
});

describe('checkAccessPolicy (pure function)', () => {
  const basePeer = {
    status: 'trusted' as const,
    accessPolicy: 'allow_all' as const,
    serviceExceptions: [] as string[],
  };

  it('returns false for non-trusted status', () => {
    expect(checkAccessPolicy({ ...basePeer, status: 'pending' }, 'guestbook')).toBe(false);
    expect(checkAccessPolicy({ ...basePeer, status: 'blocked' }, 'guestbook')).toBe(false);
  });

  describe('allow_all policy', () => {
    it('allows access with no exceptions', () => {
      const peer = { ...basePeer, accessPolicy: 'allow_all' as const };

      expect(checkAccessPolicy(peer, 'guestbook')).toBe(true);
      expect(checkAccessPolicy(peer, 'files')).toBe(true);
    });

    it('denies access to excepted services', () => {
      const peer = {
        ...basePeer,
        accessPolicy: 'allow_all' as const,
        serviceExceptions: ['files'],
      };

      expect(checkAccessPolicy(peer, 'guestbook')).toBe(true);
      expect(checkAccessPolicy(peer, 'files')).toBe(false);
    });
  });

  describe('allow_specific policy', () => {
    it('denies access with no exceptions', () => {
      const peer = {
        ...basePeer,
        accessPolicy: 'allow_specific' as const,
        serviceExceptions: [],
      };

      expect(checkAccessPolicy(peer, 'guestbook')).toBe(false);
      expect(checkAccessPolicy(peer, 'files')).toBe(false);
    });

    it('allows access only to excepted services', () => {
      const peer = {
        ...basePeer,
        accessPolicy: 'allow_specific' as const,
        serviceExceptions: ['guestbook'],
      };

      expect(checkAccessPolicy(peer, 'guestbook')).toBe(true);
      expect(checkAccessPolicy(peer, 'files')).toBe(false);
    });
  });
});
