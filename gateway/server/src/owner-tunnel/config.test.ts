import { expect, test } from 'vitest';
import {
  deviceConfigText,
  dnsConfigText,
  findSubnetClash,
  formatEndpoint,
  nextFreeDeviceAddress,
  nodeTunnelAddress,
  parseSubnetBase,
  serverConfigText,
} from './config.js';

const NODE_PRIVATE = 'uE8V7wUglCJG0u9wk/Yme3e5M3w86vacCGKsV7q6x0I=';
const NODE_PUBLIC = 'tqXPDyXlFDidd0HsJjDKydxzSS+4eBmd5QneXDenKgQ=';
const PHONE_PRIVATE = 'aGVsbG8gd29ybGQgaGVsbG8gd29ybGQgaGVsbG8gd28=';
const PHONE_PUBLIC = 'cGhvbmUgcHVibGljIGtleSBwaG9uZSBwdWJsaWMga2U=';
const TABLET_PUBLIC = 'dGFibGV0IHB1YmxpYyBrZXkgdGFibGV0IHB1YmxpYyA=';

test('a subnet setting is three numbers of a private /24, or the tunnel is off', () => {
  expect(parseSubnetBase('10.77.0')).toBe('10.77.0');
  expect(parseSubnetBase(' 192.168.200 ')).toBe('192.168.200');
  expect(parseSubnetBase('172.20.5')).toBe('172.20.5');
  expect(parseSubnetBase('010.77.0')).toBe('10.77.0');

  for (const bad of [undefined, '', '10.77', '10.77.0.0', '10.256.0', '8.8.8', '172.32.0', '10.77.x', '10.77.0/24']) {
    expect(parseSubnetBase(bad), String(bad)).toBeNull();
  }
});

test('the node is .1, and devices get the least recently used free address from .2 to .254', () => {
  expect(nodeTunnelAddress('10.77.0')).toBe('10.77.0.1');
  expect(nextFreeDeviceAddress('10.77.0', [])).toBe('10.77.0.2');
  expect(nextFreeDeviceAddress('10.77.0', ['10.77.0.2', '10.77.0.4'])).toBe('10.77.0.3');

  const all = Array.from({ length: 253 }, (_, i) => `10.77.0.${i + 2}`);
  expect(nextFreeDeviceAddress('10.77.0', all)).toBeNull();
  expect(nextFreeDeviceAddress('10.77.0', all.slice(1))).toBe('10.77.0.2');

  // An address that no device ever had comes before one that a device had.
  const freed = new Map([
    ['10.77.0.2', new Date('2026-12-01')],
    ['10.77.0.3', new Date('2026-11-01')],
  ]);
  expect(nextFreeDeviceAddress('10.77.0', [], freed)).toBe('10.77.0.4');
  // When all free addresses were used, the one freed longest ago comes first.
  expect(nextFreeDeviceAddress('10.77.0', all.slice(2), freed)).toBe('10.77.0.3');
});

test('a subnet clash is any overlap with a network, in either direction', () => {
  expect(findSubnetClash('10.77.0', ['10.10.0.0/24', '172.18.0.2/16'])).toBeNull();
  expect(findSubnetClash('10.77.0', ['10.77.0.0/24'])).toBe('10.77.0.0/24');
  expect(findSubnetClash('10.77.0', ['10.77.0.128/25'])).toBe('10.77.0.128/25');
  expect(findSubnetClash('10.77.0', ['10.0.0.0/8'])).toBe('10.0.0.0/8');
  expect(findSubnetClash('10.77.0', ['10.77.0.5'])).toBe('10.77.0.5');
  expect(findSubnetClash('10.77.0', ['not a network', 'fe80::1/64'])).toBeNull();
});

test("the node's config has its key and port, and one peer for each device, at that device's address only", () => {
  expect(
    serverConfigText({
      privateKey: NODE_PRIVATE,
      listenPort: 51820,
      peers: [
        { publicKey: PHONE_PUBLIC, address: '10.77.0.2' },
        { publicKey: TABLET_PUBLIC, address: '10.77.0.3' },
      ],
    }),
  ).toBe(
    [
      "# Written by the gateway (owner tunnel). It holds the node's private key: keep it mode 600.",
      '[Interface]',
      `PrivateKey = ${NODE_PRIVATE}`,
      'ListenPort = 51820',
      '',
      '[Peer]',
      `PublicKey = ${PHONE_PUBLIC}`,
      'AllowedIPs = 10.77.0.2/32',
      '',
      '[Peer]',
      `PublicKey = ${TABLET_PUBLIC}`,
      'AllowedIPs = 10.77.0.3/32',
      '',
    ].join('\n'),
  );
});

test("the node's config with no devices has no peers", () => {
  expect(serverConfigText({ privateKey: NODE_PRIVATE, listenPort: 51820, peers: [] })).not.toContain('[Peer]');
});

test("the node's config refuses a key or an address that could add a line", () => {
  const peer = { publicKey: PHONE_PUBLIC, address: '10.77.0.2' };

  expect(() => serverConfigText({ privateKey: 'x', listenPort: 51820, peers: [] })).toThrow();
  expect(() =>
    serverConfigText({
      privateKey: NODE_PRIVATE,
      listenPort: 51820,
      peers: [{ ...peer, publicKey: `${PHONE_PUBLIC}\nAllowedIPs = 0.0.0.0/0` }],
    }),
  ).toThrow();
  expect(() =>
    serverConfigText({ privateKey: NODE_PRIVATE, listenPort: 51820, peers: [{ ...peer, address: '0.0.0.0/0' }] }),
  ).toThrow();
});

test("a device's config sends only the node's address through the tunnel, and uses the node as its DNS server", () => {
  expect(
    deviceConfigText({
      privateKey: PHONE_PRIVATE,
      address: '10.77.0.2',
      serverPublicKey: NODE_PUBLIC,
      nodeAddress: '10.77.0.1',
      endpointHost: 'mynode.duckdns.org',
      endpointPort: 51820,
    }),
  ).toBe(
    [
      '[Interface]',
      `PrivateKey = ${PHONE_PRIVATE}`,
      'Address = 10.77.0.2/32',
      'DNS = 10.77.0.1',
      '',
      '[Peer]',
      `PublicKey = ${NODE_PUBLIC}`,
      'Endpoint = mynode.duckdns.org:51820',
      'AllowedIPs = 10.77.0.1/32',
      'PersistentKeepalive = 25',
      '',
    ].join('\n'),
  );
});

test("a device's config refuses an endpoint that is not a name or an address", () => {
  const base = {
    privateKey: PHONE_PRIVATE,
    address: '10.77.0.2',
    serverPublicKey: NODE_PUBLIC,
    nodeAddress: '10.77.0.1',
    endpointPort: 51820,
  };

  expect(() => deviceConfigText({ ...base, endpointHost: 'host\nDNS = 1.1.1.1' })).toThrow();
  expect(() => deviceConfigText({ ...base, endpointHost: 'host name' })).toThrow();
});

test('an IPv6 endpoint is written in brackets', () => {
  expect(formatEndpoint('2001:db8::7', 51820)).toBe('[2001:db8::7]:51820');
  expect(formatEndpoint('203.0.113.7', 51821)).toBe('203.0.113.7:51821');
});

test("the tunnel DNS answers the node's own names, keeps other .idknet names in, and answers resolver.arpa itself", () => {
  expect(dnsConfigText({ ownHashDomain: 'ab12cd34', nodeAddress: '10.77.0.1' })).toBe(
    [
      '# Written by the gateway (owner tunnel): the names that the tunnel DNS answers itself.',
      // An A record for the node's names, and "no record" for other types of them.
      'address=/ab12cd34.idknet/10.77.0.1',
      'local=/ab12cd34.idknet/',
      // Another node's name: "no such name", never sent out.
      'address=/idknet/',
      // So a phone does not move its lookups to an outside encrypted resolver.
      'address=/resolver.arpa/',
      '',
    ].join('\n'),
  );
});

test('the tunnel DNS config refuses a hash that could add an option', () => {
  expect(() => dnsConfigText({ ownHashDomain: 'ab12\nserver=1.1.1.1', nodeAddress: '10.77.0.1' })).toThrow();
  expect(() => dnsConfigText({ ownHashDomain: '', nodeAddress: '10.77.0.1' })).toThrow();
});
