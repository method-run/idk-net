import { expect, test, vi } from 'vitest';
import { readOwnerTunnelSettings } from './settings.js';

test('the tunnel is on with the volume setting, with the compose defaults for the rest', () => {
  expect(readOwnerTunnelSettings({ IDK_WG_CONFIG_DIR: '/wireguard' }, vi.fn())).toEqual({
    configDir: '/wireguard',
    stateDir: null,
    subnetBase: '10.77.0',
    publicPort: 51820,
  });
  expect(
    readOwnerTunnelSettings(
      {
        IDK_WG_CONFIG_DIR: '/wireguard',
        IDK_WG_STATE_DIR: '/wireguard-state',
        IDK_WG_SUBNET_BASE: '10.88.1',
        IDK_WG_PORT: '51821',
      },
      vi.fn(),
    ),
  ).toEqual({ configDir: '/wireguard', stateDir: '/wireguard-state', subnetBase: '10.88.1', publicPort: 51821 });
});

test.each(['70000', '0', '51820x', 'abc', '-1'])('a bad port %s turns the tunnel off, and the log says why', (port) => {
  const warn = vi.fn();

  expect(readOwnerTunnelSettings({ IDK_WG_CONFIG_DIR: '/w', IDK_WG_PORT: port }, warn)).toBeNull();
  expect(warn.mock.calls[0][0]).toContain('IDK_WG_PORT');
});

test('without the volume, or with a subnet that is not a private /24, the tunnel is off and the log says why', () => {
  const warn = vi.fn();

  expect(readOwnerTunnelSettings({}, warn)).toBeNull();
  expect(readOwnerTunnelSettings({ IDK_WG_CONFIG_DIR: '/w', IDK_WG_SUBNET_BASE: '8.8.8' }, warn)).toBeNull();
  expect(warn).toHaveBeenCalledTimes(2);
  expect(warn.mock.calls[1][0]).toContain('IDK_WG_SUBNET_BASE');
});

test("a tunnel subnet that overlaps one of the node's networks is refused, and the log names the network", () => {
  const env = {
    IDK_WG_CONFIG_DIR: '/w',
    INTERNAL_CIDRS: '10.10.0.0/24',
    IDK_APPS_GATEWAY_IP: '10.10.100.10',
  };
  const cases: [Record<string, string>, string[], string][] = [
    [{ IDK_WG_SUBNET_BASE: '10.10.0' }, [], '10.10.0.0/24'],
    [{ IDK_WG_SUBNET_BASE: '10.10.100' }, [], '10.10.100.10/24'],
    // The gateway-db network, which Docker numbers itself.
    [{ IDK_WG_SUBNET_BASE: '172.18.0' }, ['172.18.0.3/16'], '172.18.0.3/16'],
    // A wide network around the tunnel counts too.
    [{ IDK_WG_SUBNET_BASE: '10.77.0' }, ['10.0.0.0/8'], '10.0.0.0/8'],
  ];

  for (const [extra, local, clash] of cases) {
    const warn = vi.fn();

    expect(readOwnerTunnelSettings({ ...env, ...extra }, warn, local)).toBeNull();
    expect(warn.mock.calls[0][0]).toContain(`overlaps the node's network ${clash}`);
  }

  expect(readOwnerTunnelSettings(env, vi.fn(), ['172.18.0.3/16'])?.subnetBase).toBe('10.77.0');
});
