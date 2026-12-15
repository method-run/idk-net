// Who has the new CA, during the overlap after the owner replaces the CA. A friend has it
// when they confirmed the card the node sends now: it carries the new CA. A trusted device
// has it when its app passed the CA test on the admin door. A device that gets Let's
// Encrypt on every door it uses does not need the personal CA at all.

import { X509Certificate } from 'node:crypto';
import type { IdentityService } from './service.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { DoorUse, TrustedDevice, TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { cardDigest } from './broadcast-card.js';

const DUCKDNS_SUFFIX = '.duckdns.org';

export interface CaHolder {
  nickname: string;
  hasNewCa: boolean;
}

/**
 * has-new-ca: the app passed the CA test with the current CA. not-yet: it uses the personal
 * CA, or its app's address is not known yet, and it has not passed. not-tested: it uses the personal CA on the road, but its app gets
 * Let's Encrypt at home, so it can not run the test. not-needed: its app gets Let's Encrypt,
 * and so does the road screen, or the road screen has not been seen.
 */
export type DeviceCaState = 'has-new-ca' | 'not-yet' | 'not-tested' | 'not-needed';

export interface DeviceCaRow {
  nickname: string;
  state: DeviceCaState;
  /** The app's own address, on the admin door, or null when not seen yet. */
  home: DoorUse | null;
  /** The road screen's address, on the public door, or null when not seen yet. */
  road: DoorUse | null;
}

export interface CaReplacementStatus {
  friends: CaHolder[];
  devices: DeviceCaRow[];
  /** True when every friend has the new CA, and every device has it or does not need it. */
  everyone: boolean;
}

/**
 * List each friend and trusted device as having the new CA or not, during the overlap.
 * Null when there is no overlap. Used by the CA panel, the Home notice, and the reminder.
 *
 * @complexity O(f + d) for f friends and d devices
 */
export async function getCaReplacementStatus(deps: {
  identityService: IdentityService;
  trustStoreDb: Pick<TrustStoreDb, 'listPeers'>;
  trustedDevicesDb: Pick<TrustedDevicesDb, 'list'>;
}): Promise<CaReplacementStatus | null> {
  const { identityService, trustStoreDb, trustedDevicesDb } = deps;
  const [overlap, identity, caCertPem] = await Promise.all([
    identityService.getCaOverlap(),
    identityService.getIdentity(),
    identityService.getCustomCaCert(),
  ]);

  if (!overlap || !identity || !caCertPem) return null;

  const digest = cardDigest(identity.contactCard);
  const friends = (await trustStoreDb.listPeers())
    .filter((peer) => peer.status === 'trusted')
    .map((peer) => ({ nickname: peer.nickname, hasNewCa: peer.cardConfirmedDigest === digest }));

  const fingerprint = new X509Certificate(caCertPem).fingerprint256;
  const devices = (await trustedDevicesDb.list())
    .filter((device) => device.status === 'active')
    .map((device) => ({
      nickname: device.nickname,
      state: _deviceCaState(device, fingerprint),
      home: device.adminDoor,
      road: device.publicDoor,
    }));

  const everyone =
    friends.every((f) => f.hasNewCa) && devices.every((d) => d.state === 'has-new-ca' || d.state === 'not-needed');
  return { friends, devices, everyone };
}

/**
 * The nicknames of the active trusted devices whose app has not passed the CA test with the
 * current CA. Used by the warning before the owner leaves the easy mode.
 *
 * @complexity O(d) for d devices
 */
export async function listDevicesWithoutCa(deps: {
  identityService: Pick<IdentityService, 'getCustomCaCert'>;
  trustedDevicesDb: Pick<TrustedDevicesDb, 'list'>;
}): Promise<string[]> {
  const caCertPem = await deps.identityService.getCustomCaCert();

  if (!caCertPem) return [];

  const fingerprint = new X509Certificate(caCertPem).fingerprint256;
  return (await deps.trustedDevicesDb.list())
    .filter((device) => device.status === 'active' && device.caConfirmedFingerprint !== fingerprint)
    .map((device) => device.nickname);
}

/**
 * The nicknames of the active trusted devices whose road screen last signed in at a Duck
 * DNS name. When the owner disconnects Duck DNS, that name stops leading to the node, so
 * each of these devices needs the new address pasted on its road screen. Used by Settings.
 *
 * @complexity O(d) for d devices
 */
export async function listDevicesOnDuckdns(deps: {
  trustedDevicesDb: Pick<TrustedDevicesDb, 'list'>;
}): Promise<string[]> {
  return (await deps.trustedDevicesDb.list())
    .filter((device) => device.status === 'active' && device.publicDoor?.name.endsWith(DUCKDNS_SUFFIX))
    .map((device) => device.nickname);
}

// Until the app's own address is known, the device counts as one that uses the personal CA:
// the app may sit at the LAN address, which always gets the personal CA.
function _deviceCaState(
  device: Pick<TrustedDevice, 'caConfirmedFingerprint' | 'adminDoor' | 'publicDoor'>,
  fingerprint: string,
): DeviceCaState {
  if (device.caConfirmedFingerprint === fingerprint) return 'has-new-ca';

  if (!device.adminDoor?.letsEncrypt) return 'not-yet';
  if (device.publicDoor && !device.publicDoor.letsEncrypt) return 'not-tested';

  return 'not-needed';
}

export const _test = { deviceCaState: _deviceCaState };
