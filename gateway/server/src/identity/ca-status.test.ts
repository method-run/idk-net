import 'reflect-metadata'; // must load before @peculiar/x509 (tsyringe) — see custom-ca.ts
import { test, expect } from 'vitest';
import { X509Certificate } from 'node:crypto';
import { generateCa } from '../tls/custom-ca.js';
import { cardDigest } from './broadcast-card.js';
import { getCaReplacementStatus, listDevicesOnDuckdns, listDevicesWithoutCa, _test } from './ca-status.js';
import type { IdentityService } from './service.js';
import type { TrustStorePeer } from '../db/trust-store-db.js';
import type { DoorUse, TrustedDevice } from '../db/trusted-devices-db.js';

const { deviceCaState } = _test;
const CARD = { version: 3, nickname: 'alice', public_key: 'pk', hash_domain: 'abcd1234', endpoints: [] };
const OVERLAP = {
  endsAt: new Date('2027-01-12'),
  latestEnd: new Date('2036-11-27'),
  crossSignedPem: 'COPY',
  remindedAt: null,
};
const LAN: DoorUse = { name: '192.168.1.20', letsEncrypt: false };
const PUBLIC_IP: DoorUse = { name: '203.0.113.5', letsEncrypt: false };
const DUCK: DoorUse = { name: 'a.duckdns.org', letsEncrypt: true };

async function setup(opts: { overlap?: typeof OVERLAP | null } = {}) {
  const ca = await generateCa('alice personal CA');
  const fingerprint = new X509Certificate(ca.certPem).fingerprint256;
  const identityService = {
    getCaOverlap: async () => (opts.overlap === undefined ? OVERLAP : opts.overlap),
    getIdentity: async () => ({ contactCard: CARD }),
    getCustomCaCert: async () => ca.certPem,
  } as unknown as IdentityService;
  const peer = (nickname: string, digest: string | null, status = 'trusted') =>
    ({ nickname, status, cardConfirmedDigest: digest }) as unknown as TrustStorePeer;
  const device = (
    nickname: string,
    fp: string | null,
    doors: { home?: DoorUse; road?: DoorUse } = {},
    status = 'active',
  ) =>
    ({
      nickname,
      status,
      caConfirmedFingerprint: fp,
      adminDoor: doors.home ?? null,
      publicDoor: doors.road ?? null,
    }) as unknown as TrustedDevice;
  return { identityService, fingerprint, peer, device, digest: cardDigest(CARD as never) };
}

test('during the overlap, a friend has the new CA once they confirm the current card, a device once it passes the CA test', async () => {
  const { identityService, fingerprint, peer, device, digest } = await setup();

  const status = await getCaReplacementStatus({
    identityService,
    trustStoreDb: { listPeers: async () => [peer('bob', digest), peer('carol', 'old'), peer('dave', null, 'blocked')] },
    trustedDevicesDb: {
      list: async () => [
        device('pixel', fingerprint, { home: LAN, road: PUBLIC_IP }),
        device('tablet', null, { home: LAN }),
        device('old', null, {}, 'revoked'),
      ],
    },
  });

  expect(status).toEqual({
    friends: [
      { nickname: 'bob', hasNewCa: true },
      { nickname: 'carol', hasNewCa: false },
    ],
    devices: [
      { nickname: 'pixel', state: 'has-new-ca', home: LAN, road: PUBLIC_IP },
      { nickname: 'tablet', state: 'not-yet', home: LAN, road: null },
    ],
    everyone: false,
  });
});

test('a device that gets Let’s Encrypt at every address it uses does not need the new CA, and counts toward everyone', async () => {
  const { identityService, fingerprint, peer, device, digest } = await setup();

  const status = await getCaReplacementStatus({
    identityService,
    trustStoreDb: { listPeers: async () => [peer('bob', digest)] },
    trustedDevicesDb: {
      list: async () => [device('pixel', fingerprint, { home: LAN }), device('pad', null, { home: DUCK, road: DUCK })],
    },
  });

  expect(status?.devices.map((d) => d.state)).toEqual(['has-new-ca', 'not-needed']);
  expect(status?.everyone).toBe(true);
});

test('each device state follows from the addresses it used and its CA test', async () => {
  const { fingerprint } = await setup();
  const state = (fp: string | null, home: DoorUse | null, road: DoorUse | null) =>
    deviceCaState({ caConfirmedFingerprint: fp, adminDoor: home, publicDoor: road }, fingerprint);

  // Passed with the current CA.
  expect(state(fingerprint, LAN, PUBLIC_IP)).toBe('has-new-ca');
  // The app at the LAN address has not passed yet.
  expect(state(null, LAN, null)).toBe('not-yet');
  // Passed with the old CA only.
  expect(state('old', LAN, null)).toBe('not-yet');
  // Not seen at any address yet: it may use the personal CA.
  expect(state(null, null, null)).toBe('not-yet');
  // The app gets Let's Encrypt at home, but the road address uses the personal CA.
  expect(state(null, DUCK, PUBLIC_IP)).toBe('not-tested');
  // The app gets Let's Encrypt, and so does the road screen, or it has not been seen.
  expect(state(null, DUCK, DUCK)).toBe('not-needed');
  expect(state(null, DUCK, null)).toBe('not-needed');
  // Seen only on the road: the app's own address may be the LAN address.
  expect(state(null, null, DUCK)).toBe('not-yet');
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

test('the devices without the personal CA are the active ones that have not passed the CA test', async () => {
  const { identityService, fingerprint, device } = await setup({ overlap: null });

  const names = await listDevicesWithoutCa({
    identityService,
    trustedDevicesDb: {
      list: async () => [
        device('pixel', fingerprint, { home: LAN }),
        device('tablet', 'an old CA', { home: DUCK }),
        device('laptop', null, { home: DUCK }),
        device('old', null, {}, 'revoked'),
      ],
    },
  });

  expect(names).toEqual(['tablet', 'laptop']);
});

test('the devices on a Duck DNS name are the active ones whose road screen last signed in there', async () => {
  const { device } = await setup({ overlap: null });

  const names = await listDevicesOnDuckdns({
    trustedDevicesDb: {
      list: async () => [
        device('pixel', null, { road: { name: 'alice.duckdns.org', letsEncrypt: true } }),
        device('tablet', null, { road: PUBLIC_IP }),
        device('laptop', null, { home: DUCK }),
        device('old', null, { road: { name: 'alice.duckdns.org', letsEncrypt: true } }, 'revoked'),
      ],
    },
  });

  expect(names).toEqual(['pixel']);
});
