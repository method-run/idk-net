import { test, expect } from 'vitest';
import {
  isIdknetName,
  nodeLeafName,
  parseIdknetHost,
  publicNameCandidate,
  resolveOwnerServiceTarget,
  serviceHostName,
} from './idknet-host.js';

const OWNER_MAP: Record<string, string> = { guestbook: 'http://guestbook:3001', social: 'http://gotosocial:8080' };
const lookup = async (service: string) => OWNER_MAP[service] ?? null;

test('routes <service>.<own hash>.idknet to its upstream, with or without a port', async () => {
  expect(await resolveOwnerServiceTarget('guestbook.abcd1234.idknet', 'abcd1234', lookup)).toEqual({
    service: 'guestbook',
    upstream: 'http://guestbook:3001',
  });
  expect(await resolveOwnerServiceTarget('social.abcd1234.idknet:443', 'abcd1234', lookup)).toEqual({
    service: 'social',
    upstream: 'http://gotosocial:8080',
  });
});

test("refuses another node's hash, so the node never answers as a friend", async () => {
  expect(await resolveOwnerServiceTarget('guestbook.deadbeef.idknet', 'abcd1234', lookup)).toBeNull();
});

test("refuses the bare apex, which is the node's own identity", async () => {
  expect(await resolveOwnerServiceTarget('abcd1234.idknet', 'abcd1234', lookup)).toBeNull();
});

test('refuses an unknown service, a non-.idknet host, a malformed host, and no host', async () => {
  expect(await resolveOwnerServiceTarget('ghost.abcd1234.idknet', 'abcd1234', lookup)).toBeNull();
  expect(await resolveOwnerServiceTarget('example.com', 'abcd1234', lookup)).toBeNull();
  expect(await resolveOwnerServiceTarget('a.b.abcd1234.idknet', 'abcd1234', lookup)).toBeNull();
  expect(await resolveOwnerServiceTarget(undefined, 'abcd1234', lookup)).toBeNull();
});

test('parses a bare hash domain (no service)', () => {
  expect(parseIdknetHost('abcd1234.idknet')).toEqual({ hashDomain: 'abcd1234' });
});

test('parses a service subdomain', () => {
  expect(parseIdknetHost('guestbook.abcd1234.idknet')).toEqual({ hashDomain: 'abcd1234', service: 'guestbook' });
});

test('strips a :port from the host header', () => {
  expect(parseIdknetHost('guestbook.abcd1234.idknet:3001')).toEqual({ hashDomain: 'abcd1234', service: 'guestbook' });
  expect(parseIdknetHost('abcd1234.idknet:8080')).toEqual({ hashDomain: 'abcd1234' });
});

test('returns null for non-.idknet hosts', () => {
  expect(parseIdknetHost('example.com')).toBeNull();
  expect(parseIdknetHost('abcd1234.example.com')).toBeNull();
});

test('returns null for more than two labels before .idknet', () => {
  expect(parseIdknetHost('a.b.abcd1234.idknet')).toBeNull();
});

test('isIdknetName matches any .idknet name, in any case, with a port or a trailing dot', () => {
  for (const host of [
    'abcd1234.idknet',
    'social.abcd1234.idknet:8443',
    'A.B.ABCD1234.IDKNET',
    'abcd1234.idknet.',
    'idknet',
  ]) {
    expect(isIdknetName(host), host).toBe(true);
  }

  for (const host of [undefined, '', 'example.com', '192.168.1.10:8443', 'idknet.example.com', 'notidknet']) {
    expect(isIdknetName(host), String(host)).toBe(false);
  }
});

test('parseIdknetHost reads any case and a trailing dot the same as lower case', () => {
  expect(parseIdknetHost('Social.ABCD1234.IDKNET:8443')).toEqual({ hashDomain: 'abcd1234', service: 'social' });
  expect(parseIdknetHost('abcd1234.idknet.')).toEqual({ hashDomain: 'abcd1234' });
  expect(parseIdknetHost('A.B.ABCD1234.IDKNET')).toBeNull();
});

test('builds a service name that parses back to the same service and hash', () => {
  expect(serviceHostName('social', 'abcd1234')).toBe('social.abcd1234.idknet');
  expect(parseIdknetHost(serviceHostName('social', 'abcd1234'))).toEqual({ hashDomain: 'abcd1234', service: 'social' });
  expect(nodeLeafName('abcd1234')).toBe('node.abcd1234.idknet');
});

test("tells which Host could be an app's public name, so other requests need no lookup", () => {
  expect(publicNameCandidate('Social.Alice.DuckDNS.org.:443')).toBe('social.alice.duckdns.org');
  expect(publicNameCandidate('alice.duckdns.org')).toBe('alice.duckdns.org');
  expect(publicNameCandidate('social.example.com')).toBe('social.example.com');
  expect(publicNameCandidate('localhost:8444')).toBeNull();
  expect(publicNameCandidate('example.com')).toBeNull();
  expect(publicNameCandidate('192.168.4.35:443')).toBeNull();
  expect(publicNameCandidate('[::1]:8444')).toBeNull();
  expect(publicNameCandidate('social.abcd1234.idknet')).toBeNull();
  expect(publicNameCandidate('a..b.c')).toBeNull();
  expect(publicNameCandidate(undefined)).toBeNull();
});
