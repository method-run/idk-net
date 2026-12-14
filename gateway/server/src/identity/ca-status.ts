// Who has the new CA, during the overlap after the owner replaces the CA. A friend has it
// when they confirmed the card the node sends now: it carries the new CA. A trusted device
// has it when it reached the admin door and confirmed the current CA. In the easy mode,
// devices use Let's Encrypt, so they are left out.

import { X509Certificate } from 'node:crypto';
import type { IdentityService } from './service.js';
import type { TrustStoreDb } from '../db/trust-store-db.js';
import type { TrustedDevicesDb } from '../db/trusted-devices-db.js';
import { cardDigest } from './broadcast-card.js';

export interface CaHolder {
  nickname: string;
  hasNewCa: boolean;
}

export interface CaReplacementStatus {
  friends: CaHolder[];
  /** Null in the easy mode: devices use Let's Encrypt, so they do not need the CA. */
  devices: CaHolder[] | null;
  /** True when every friend and every device listed has the new CA. */
  everyone: boolean;
}

/**
 * List each friend and trusted device as having the new CA or not, during the overlap.
 * Null when there is no overlap. Used by the CA panel in Settings and the Home notice.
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
  const devices =
    (await identityService.getTrustMode()) === 'easy'
      ? null
      : (await trustedDevicesDb.list())
          .filter((device) => device.status === 'active')
          .map((device) => ({ nickname: device.nickname, hasNewCa: device.caConfirmedFingerprint === fingerprint }));

  const everyone = [...friends, ...(devices ?? [])].every((holder) => holder.hasNewCa);
  return { friends, devices, everyone };
}
