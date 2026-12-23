import { expect, test } from 'vitest';
import { _test, chooseTunnelEndpoint } from './endpoint.js';

const { isPublicHost } = _test;
const NONE = { duckdnsHostname: null, duckdnsLastError: null, publicEndpoint: null, detectedIp: null };

test('Duck DNS comes first when you turned it on, because the apps look the name up at each start', () => {
  expect(
    chooseTunnelEndpoint({
      duckdnsHostname: 'mynode',
      duckdnsLastError: null,
      publicEndpoint: 'https://203.0.113.7:8443',
      detectedIp: '198.51.100.9',
    }),
  ).toEqual({ host: 'mynode.duckdns.org', source: 'duckdns', warning: null });
});

test("without Duck DNS, the contact card's public address comes next", () => {
  expect(chooseTunnelEndpoint({ ...NONE, publicEndpoint: 'https://203.0.113.7:8443', detectedIp: '1.2.3.4' })).toEqual({
    host: '203.0.113.7',
    source: 'public-endpoint',
    warning: null,
  });
  expect(chooseTunnelEndpoint({ ...NONE, publicEndpoint: 'https://node.example.org:8443' })).toEqual({
    host: 'node.example.org',
    source: 'public-endpoint',
    warning: null,
  });
  expect(chooseTunnelEndpoint({ ...NONE, publicEndpoint: 'https://[2001:db8::7]:8443' })).toEqual({
    host: '2001:db8::7',
    source: 'public-endpoint',
    warning: null,
  });
});

test('a card address that a phone on the road can not reach is skipped for the detected public IP', () => {
  for (const local of ['https://localhost:8443', 'https://host.docker.internal:8443', 'https://192.168.1.50:8443']) {
    expect(chooseTunnelEndpoint({ ...NONE, publicEndpoint: local, detectedIp: '203.0.113.7' }), local).toEqual({
      host: '203.0.113.7',
      source: 'detected-ip',
      warning: null,
    });
  }
});

test('a Duck DNS name whose last update failed is skipped, with a warning; it is the last choice', () => {
  const failing = { ...NONE, duckdnsHostname: 'mynode', duckdnsLastError: 'KO' };

  expect(chooseTunnelEndpoint({ ...failing, detectedIp: '203.0.113.7' })).toEqual({
    host: '203.0.113.7',
    source: 'detected-ip',
    warning: 'duckdns-failing',
  });
  expect(chooseTunnelEndpoint(failing)).toEqual({
    host: 'mynode.duckdns.org',
    source: 'duckdns',
    warning: 'duckdns-failing',
  });
});

test('no public address gives no endpoint', () => {
  expect(chooseTunnelEndpoint(NONE)).toBeNull();
  expect(chooseTunnelEndpoint({ ...NONE, publicEndpoint: 'not a url', detectedIp: '10.0.0.5' })).toBeNull();
});

test('a public host is a public address or a name outside the home network', () => {
  expect(isPublicHost('203.0.113.7')).toBe(true);
  expect(isPublicHost('node.example.org')).toBe(true);

  for (const local of [
    '10.1.2.3',
    '127.0.0.1',
    'fd00::1',
    'localhost',
    'printer.local',
    'host.docker.internal',
    'nas.lan',
    'ab12cd34.idknet',
    'router.home.arpa',
    'nas',
  ]) {
    expect(isPublicHost(local), local).toBe(false);
  }
});
