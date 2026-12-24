import { FriendNameTakenError, withScheduleReset, type TrustStoreDb, type TrustStorePeer } from './trust-store-db.js';
import type { TrustedDevice, TrustedDevicesDb } from './trusted-devices-db.js';
import type { EnrollCodesDb } from './enroll-codes-db.js';
import {
  TunnelAddressTakenError,
  type OwnerTunnelDb,
  type NewTunnelDevice,
  type OwnerTunnelDevice,
  type StoredTunnelServerKey,
} from './owner-tunnel-db.js';
import { ServiceNameTakenError, normalizeFriendRefusedPaths, type Service, type ServicesDb } from './services-db.js';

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
      // Like the unique index on hash_domain (migration 0031).
      if (data.hashDomain && peers.some((p) => p.hashDomain === data.hashDomain)) throw new FriendNameTakenError();

      const peer: TrustStorePeer = {
        id: crypto.randomUUID(),
        nickname: data.nickname,
        publicKey: data.publicKey,
        hashDomain: data.hashDomain ?? null,
        endpoints: data.endpoints,
        status: data.status ?? 'trusted',
        statusBeforeBlock: null,
        notes: data.notes ?? null,
        addedAt: new Date(),
        lastSeen: null,
        cardConfirmedDigest: null,
        cardNextAttemptAt: null,
        cardFailedAttempts: 0,
        cardLastError: null,
        nodeCode: data.nodeCode ?? null,
        mldsaPublicKey: data.mldsaPublicKey ?? null,
        nodeCaCertPem: data.nodeCaCertPem ?? null,
        cardIssuedAt: data.cardIssuedAt ?? null,
      };
      peers.push(peer);
      return peer;
    },
    async updatePeer(id, update) {
      const data = withScheduleReset(update);
      const peer = peers.find((p) => p.id === id);

      if (!peer) return null;

      if (data.hashDomain && peers.some((p) => p.id !== id && p.hashDomain === data.hashDomain)) {
        throw new FriendNameTakenError();
      }

      if (data.status !== undefined) peer.status = data.status;
      if (data.statusBeforeBlock !== undefined) peer.statusBeforeBlock = data.statusBeforeBlock;
      if (data.nickname !== undefined) peer.nickname = data.nickname;
      if (data.notes !== undefined) peer.notes = data.notes;
      if (data.endpoints !== undefined) peer.endpoints = data.endpoints;
      if (data.cardConfirmedDigest !== undefined) peer.cardConfirmedDigest = data.cardConfirmedDigest;
      if (data.cardNextAttemptAt !== undefined) peer.cardNextAttemptAt = data.cardNextAttemptAt;
      if (data.cardFailedAttempts !== undefined) peer.cardFailedAttempts = data.cardFailedAttempts;
      if (data.cardLastError !== undefined) peer.cardLastError = data.cardLastError;
      if (data.hashDomain !== undefined) peer.hashDomain = data.hashDomain;
      if (data.publicKey !== undefined) peer.publicKey = data.publicKey;
      if (data.nodeCode !== undefined) peer.nodeCode = data.nodeCode;
      if (data.mldsaPublicKey !== undefined) peer.mldsaPublicKey = data.mldsaPublicKey;
      if (data.nodeCaCertPem !== undefined) peer.nodeCaCertPem = data.nodeCaCertPem;
      if (data.cardIssuedAt !== undefined) peer.cardIssuedAt = data.cardIssuedAt;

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
    async getPeerByNodeCode(nodeCode) {
      return peers.find((p) => p.nodeCode === nodeCode) ?? null;
    },
  };
}

/**
 * Create an in-memory TrustedDevicesDb for testing.
 * Used by the device routes and app integration tests.
 *
 * @complexity O(n) for list/find operations
 */
export function createMockTrustedDevicesDb(): TrustedDevicesDb & { _devices: TrustedDevice[] } {
  const devices: TrustedDevice[] = [];
  return {
    _devices: devices,
    async list() {
      return [...devices];
    },
    async findActiveByPublicKey(publicKeyJwk) {
      return devices.find((d) => d.publicKeyJwk === publicKeyJwk && d.status === 'active') ?? null;
    },
    async enroll(data) {
      const device: TrustedDevice = {
        id: crypto.randomUUID(),
        nickname: data.nickname,
        publicKeyJwk: data.publicKeyJwk,
        status: 'active',
        enrolledAt: new Date(),
        lastSeenAt: null,
        lastSeenIp: null,
        caConfirmedFingerprint: null,
        adminDoor: null,
        publicDoor: null,
      };
      devices.push(device);
      return device;
    },
    async revoke(id) {
      const device = devices.find((d) => d.id === id);

      if (!device) return false;

      device.status = 'revoked';
      return true;
    },
    async remove(id) {
      const idx = devices.findIndex((d) => d.id === id);

      if (idx === -1) return false;

      devices.splice(idx, 1);
      return true;
    },
    async recordSeen(id, ip) {
      const device = devices.find((d) => d.id === id);

      if (device) {
        device.lastSeenAt = new Date();
        device.lastSeenIp = ip;
      }
    },
    async recordCaConfirmed(id, fingerprint) {
      const device = devices.find((d) => d.id === id);

      if (device) device.caConfirmedFingerprint = fingerprint;
    },
    async isActive(id) {
      return devices.some((d) => d.id === id && d.status === 'active');
    },
    async recordDoorUse(id, door, use) {
      const device = devices.find((d) => d.id === id);

      if (device) device[door === 'admin' ? 'adminDoor' : 'publicDoor'] = use;
    },
  };
}

type MockEnrollCode = { codeHash: string; expiresAt: Date; usedAt: Date | null };

/**
 * Create an in-memory EnrollCodesDb for testing.
 * Used by the device routes and app integration tests.
 *
 * @complexity O(n) for consume
 */
export function createMockEnrollCodesDb(): EnrollCodesDb & { _codes: MockEnrollCode[] } {
  const codes: MockEnrollCode[] = [];
  return {
    _codes: codes,
    async create(data) {
      codes.push({ codeHash: data.codeHash, expiresAt: data.expiresAt, usedAt: null });
    },
    async consume(codeHash, now) {
      const code = codes.find((c) => c.codeHash === codeHash && c.usedAt === null && c.expiresAt > now);

      if (!code) return false;

      code.usedAt = now;
      return true;
    },
  };
}

/**
 * Create an in-memory ServicesDb for testing, with optional seed rows.
 * Used by the device RPC, services route, and app tests.
 *
 * @complexity O(n) for list/find operations
 */
export function createMockServicesDb(seed: Service[] = []): ServicesDb & { _services: Service[] } {
  const rows: Service[] = [...seed];
  return {
    _services: rows,
    async list() {
      return [...rows];
    },
    async listEnabled() {
      return rows.filter((s) => s.enabled);
    },
    async getByName(name) {
      return rows.find((s) => s.name === name) ?? null;
    },
    async getByPublicHost(host) {
      return rows.find((s) => s.publicHost === host) ?? null;
    },
    async create(data) {
      const service: Service = {
        id: crypto.randomUUID(),
        name: data.name,
        tier: data.tier,
        upstreamUrl: data.upstreamUrl,
        exposure: data.exposure ?? 'path',
        egress: data.egress ?? 'none',
        app: data.app ?? null,
        partOf: data.partOf ?? null,
        friendRefusedPaths: data.friendRefusedPaths ? normalizeFriendRefusedPaths(data.friendRefusedPaths) : null,
        publicHost: data.publicHost ?? null,
        enabled: true,
        createdAt: new Date(),
      };
      rows.push(service);
      return service;
    },
    async update(name, data) {
      const service = rows.find((s) => s.name === name);

      if (!service) return null;

      if (data.tier !== undefined) service.tier = data.tier;
      if (data.upstreamUrl !== undefined) service.upstreamUrl = data.upstreamUrl;
      if (data.exposure !== undefined) service.exposure = data.exposure;
      if (data.egress !== undefined) service.egress = data.egress;
      if (data.publicHost !== undefined) service.publicHost = data.publicHost;

      if (data.friendRefusedPaths !== undefined) {
        service.friendRefusedPaths = data.friendRefusedPaths
          ? normalizeFriendRefusedPaths(data.friendRefusedPaths)
          : null;
      }

      if (data.enabled !== undefined) service.enabled = data.enabled;

      return service;
    },
    async remove(name) {
      const idx = rows.findIndex((s) => s.name === name);

      if (idx === -1) return false;

      rows.splice(idx, 1);
      return true;
    },
    // Like the real table: a taken name refuses the whole set.
    async createMany(data) {
      const names = data.map((d) => d.name);

      if (new Set(names).size !== names.length || rows.some((s) => names.includes(s.name))) {
        throw new ServiceNameTakenError();
      }

      const created: Service[] = [];

      for (const d of data) created.push(await this.create(d));

      return created;
    },
    async removeMany(names) {
      let removed = 0;

      for (const name of names) {
        if (await this.remove(name)) removed++;
      }

      return removed;
    },
    async ensureSeed(data) {
      if (!rows.some((s) => s.name === data.name)) await this.create(data);
    },
  };
}

/**
 * Create an in-memory OwnerTunnelDb for testing. Like the database, it refuses a second
 * active device at one tunnel address.
 * Used by the owner tunnel's service and route tests.
 *
 * @complexity O(n) for list, add, and find
 */
export function createMockOwnerTunnelDb(): OwnerTunnelDb & {
  _devices: OwnerTunnelDevice[];
  _serverKey: StoredTunnelServerKey | null;
} {
  const store = {
    _devices: [] as OwnerTunnelDevice[],
    _serverKey: null as StoredTunnelServerKey | null,
    async getServerKey() {
      return store._serverKey;
    },
    async saveServerKey(key: StoredTunnelServerKey) {
      store._serverKey ??= key;
    },
    async listDevices() {
      return [...store._devices];
    },
    async addDevice(data: NewTunnelDevice) {
      if (store._devices.some((d) => !d.revokedAt && d.address === data.address)) throw new TunnelAddressTakenError();

      const device: OwnerTunnelDevice = { id: crypto.randomUUID(), ...data, createdAt: new Date(), revokedAt: null };
      store._devices.push(device);
      return device;
    },
    async revokeDevice(id: string) {
      const device = store._devices.find((d) => d.id === id && !d.revokedAt);

      if (!device) return false;

      device.revokedAt = new Date();
      return true;
    },
    async findActiveByAddress(address: string) {
      return store._devices.find((d) => !d.revokedAt && d.address === address) ?? null;
    },
  };
  return store;
}
