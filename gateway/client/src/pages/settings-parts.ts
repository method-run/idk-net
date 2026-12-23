import { ANCHOR } from '../lib/anchors.ts';

export type SettingsPartId =
  | typeof ANCHOR.publicAddress
  | typeof ANCHOR.deviceTrust
  | typeof ANCHOR.trustedDevices
  | typeof ANCHOR.ownerTunnel
  | typeof ANCHOR.alerts
  | typeof ANCHOR.nodeName
  | typeof ANCHOR.password;

export interface SettingsPart {
  id: SettingsPartId;
  /** The part's heading, and its name in the list at the top and in each link to it. */
  title: string;
  /** What the part is for, after its name in the list at the top. */
  what?: string;
  /** The parts that this part needs, each with the words before the link to it. */
  needs: readonly { id: SettingsPartId; why: string }[];
}

/**
 * The parts of Settings, in the order to set up a new node. The list at the top, the id and
 * the heading of each part, and each link to a part read from this table.
 */
export const SETTINGS_PARTS: readonly SettingsPart[] = [
  {
    id: ANCHOR.publicAddress,
    title: 'Public address',
    what: 'where friends and your own phone reach your node. Set it first.',
    needs: [],
  },
  {
    id: ANCHOR.deviceTrust,
    title: 'How your devices trust your node',
    what: 'stops the browser’s warning.',
    needs: [{ id: ANCHOR.publicAddress, why: 'The easy way needs a Duck DNS name from' }],
  },
  {
    id: ANCHOR.trustedDevices,
    title: 'Trusted devices',
    what: 'enroll your phone, to use your node away from home.',
    needs: [
      { id: ANCHOR.deviceTrust, why: 'The phone must trust your node first:' },
      { id: ANCHOR.publicAddress, why: 'The phone saves the address from' },
    ],
  },
  {
    id: ANCHOR.ownerTunnel,
    title: 'Tunnel for your devices',
    what: 'open your apps by name from your phone or computer, at home and on the road.',
    needs: [
      { id: ANCHOR.publicAddress, why: 'The tunnel goes to the address from' },
      { id: ANCHOR.deviceTrust, why: 'Each device must trust your node:' },
    ],
  },
  {
    id: ANCHOR.alerts,
    title: 'Alerts',
    what: 'your node tells you when the public address changes.',
    needs: [],
  },
  { id: ANCHOR.nodeName, title: 'Node name', needs: [] },
  { id: ANCHOR.password, title: 'Password', needs: [] },
];

/**
 * One part of Settings, by its id.
 *
 * @complexity O(n) in the number of parts
 */
export function settingsPart(id: SettingsPartId): SettingsPart {
  const part = SETTINGS_PARTS.find((p) => p.id === id);

  if (!part) throw new Error(`No part of Settings has the id ${id}`);

  return part;
}
