import 'reflect-metadata'; // must load before @peculiar/x509 (tsyringe) — see custom-ca.ts
import { test, expect } from 'vitest';
import { X509Certificate } from 'node:crypto';
import { generateCa } from '../tls/custom-ca.js';
import { cardDigest } from './broadcast-card.js';
import { getCaReplacementStatus } from './ca-status.js';
import type { IdentityService, TrustMode } from './service.js';
import type { TrustStorePeer } from '../db/trust-store-db.js';
import type { TrustedDevice } from '../db/trusted-devices-db.js';

const CARD = { version: 3, nickname: 'alice', public_key: 'pk', hash_domain: 'abcd1234', endpoints: [] };
const OVERLAP = {
  endsAt: new Date('2027-01-12'),
  latestEnd: new Date('2036-11-27'),
  crossSignedPem: 'COPY',
  remindedAt: null,
};

async function setup(opts: { overlap?: typeof OVERLAP | null; mode?: TrustMode } = {}) {
  const ca = await generateCa('alice personal CA');
  const fingerprint = new X509Certificate(ca.certPem).fingerprint256;
  const identityService = {
    getCaOverlap: async () => (opts.overlap === undefined ? OVERLAP : opts.overlap),
    getIdentity: async () => ({ contactCard: CARD }),
    getCustomCaCert: async () => ca.certPem,
    getTrustMode: async () => opts.mode ?? 'private',
  } as unknown as IdentityService;
  const peer = (nickname: string, digest: string | null, status = 'trusted') =>
    ({ nickname, status, cardConfirmedDigest: digest }) as unknown as TrustStorePeer;
  const device = (nickname: string, fp: string | null, status = 'active') =>
    ({ nickname, status, caConfirmedFingerprint: fp }) as unknown as TrustedDevice;
  return { identityService, fingerprint, peer, device, digest: cardDigest(CARD as never) };
}

test('during the overlap, a friend has the new CA once they confirm the current card, a device once it confirms the CA', async () => {
  const { identityService, fingerprint, peer, device, digest } = await setup();

  const status = await getCaReplacementStatus({
    identityService,
    trustStoreDb: { listPeers: async () => [peer('bob', digest), peer('carol', 'old'), peer('dave', null, 'blocked')] },
    trustedDevicesDb: {
      list: async () => [device('pixel', fingerprint), device('tablet', null), device('old', null, 'revoked')],
    },
  });

  expect(status).toEqual({
    friends: [
      { nickname: 'bob', hasNewCa: true },
      { nickname: 'carol', hasNewCa: false },
    ],
    devices: [
      { nickname: 'pixel', hasNewCa: true },
      { nickname: 'tablet', hasNewCa: false },
    ],
    everyone: false,
  });
});

test('when everyone has it, the status says so', async () => {
  const { identityService, fingerprint, peer, device, digest } = await setup();

  const status = await getCaReplacementStatus({
    identityService,
    trustStoreDb: { listPeers: async () => [peer('bob', digest)] },
    trustedDevicesDb: { list: async () => [device('pixel', fingerprint)] },
  });

  expect(status?.everyone).toBe(true);
});

test('in the easy mode, devices are left out', async () => {
  const { identityService, peer, device, digest } = await setup({ mode: 'easy' });

  const status = await getCaReplacementStatus({
    identityService,
    trustStoreDb: { listPeers: async () => [peer('bob', digest)] },
    trustedDevicesDb: { list: async () => [device('pixel', null)] },
  });

  expect(status).toEqual({ friends: [{ nickname: 'bob', hasNewCa: true }], devices: null, everyone: true });
});

test('with no overlap, there is no status', async () => {
  const { identityService } = await setup({ overlap: null });

  expect(
    await getCaReplacementStatus({
      identityService,
      trustStoreDb: { listPeers: async () => [] },
      trustedDevicesDb: { list: async () => [] },
    }),
  ).toBeNull();
});
