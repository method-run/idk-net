/**
 * The ids that a link or a button on another part leads to. One table, so a renamed id is a
 * compile error at each link, not a link that leads nowhere.
 * Used by Settings, its parts, and the road screen.
 */
export const ANCHOR = {
  publicAddress: 'public-address',
  deviceTrust: 'device-trust',
  personalCa: 'personal-ca',
  trustedDevices: 'trusted-devices',
  ownerTunnel: 'owner-tunnel',
  alerts: 'alerts',
  nodeName: 'node-name',
  password: 'password',
  homeAddress: 'home-address',
  homeAddressField: 'gateway-url',
} as const;

export type Anchor = (typeof ANCHOR)[keyof typeof ANCHOR];

/**
 * The link target for a part, such as "#alerts".
 *
 * @complexity O(1)
 */
export function anchorHref(id: Anchor): string {
  return `#${id}`;
}
