import { test, expect } from 'vitest';
import {
  isPrivateOrReservedIp,
  isLoopbackLinkLocalOrUnspecified,
  stripIpBrackets,
  ipv6ToBytes,
} from './ip-classify.js';

test('classifies private/reserved IPv4 as unsafe', () => {
  for (const ip of [
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.1',
    '192.168.1.1',
    '169.254.169.254',
    '0.0.0.0',
  ]) {
    expect(isPrivateOrReservedIp(ip)).toBe(true);
  }
});

test('classifies CGNAT 100.64/10 as unsafe (the gap the old regex missed)', () => {
  expect(isPrivateOrReservedIp('100.64.0.1')).toBe(true);
  expect(isPrivateOrReservedIp('100.127.255.255')).toBe(true);
  // 100.63 and 100.128 are outside CGNAT — public.
  expect(isPrivateOrReservedIp('100.63.0.1')).toBe(false);
  expect(isPrivateOrReservedIp('100.128.0.1')).toBe(false);
});

test('allows public IPv4', () => {
  expect(isPrivateOrReservedIp('203.0.113.1')).toBe(false);
  expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);
  expect(isPrivateOrReservedIp('172.15.0.1')).toBe(false); // just below 172.16
  expect(isPrivateOrReservedIp('172.32.0.1')).toBe(false); // just above 172.31
});

test('classifies IPv6 loopback / link-local / ULA / unspecified as unsafe (bracketed)', () => {
  expect(isPrivateOrReservedIp('[::1]')).toBe(true);
  expect(isPrivateOrReservedIp('[::]')).toBe(true);
  expect(isPrivateOrReservedIp('[fe80::1]')).toBe(true);
  expect(isPrivateOrReservedIp('[fd00::1]')).toBe(true);
  expect(isPrivateOrReservedIp('[fc00::abcd]')).toBe(true);
});

test('classifies IPv4-mapped IPv6 by the embedded IPv4', () => {
  // ::ffff:a9fe:a9fe is 169.254.169.254 (cloud metadata) in mapped hex form.
  expect(isPrivateOrReservedIp('[::ffff:a9fe:a9fe]')).toBe(true);
  expect(isPrivateOrReservedIp('[::ffff:10.0.0.1]')).toBe(true);
  // A mapped PUBLIC IPv4 is still public.
  expect(isPrivateOrReservedIp('[::ffff:8.8.8.8]')).toBe(false);
});

test('classifies IPv4-compatible IPv6 (::a.b.c.d, deprecated) by the embedded IPv4', () => {
  expect(isPrivateOrReservedIp('[::169.254.169.254]')).toBe(true); // metadata via compat form
  expect(isPrivateOrReservedIp('[::10.0.0.1]')).toBe(true);
});

test('classifies deprecated site-local fec0::/10 as unsafe', () => {
  expect(isPrivateOrReservedIp('[fec0::1]')).toBe(true);
});

test('allows public IPv6', () => {
  expect(isPrivateOrReservedIp('[2606:4700:4700::1111]')).toBe(false);
  expect(isPrivateOrReservedIp('[2001:4860:4860::8888]')).toBe(false);
});

test('non-IP hostnames are not classified as IP-private (handled by name policy)', () => {
  expect(isPrivateOrReservedIp('example.com')).toBe(false);
  expect(isPrivateOrReservedIp('localhost')).toBe(false);
});

test('stripIpBrackets removes IPv6 brackets only', () => {
  expect(stripIpBrackets('[::1]')).toBe('::1');
  expect(stripIpBrackets('127.0.0.1')).toBe('127.0.0.1');
  expect(stripIpBrackets('example.com')).toBe('example.com');
});

test('ipv6ToBytes expands :: and embedded IPv4', () => {
  expect(ipv6ToBytes('::1')).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1]);
  expect(ipv6ToBytes('::ffff:127.0.0.1')?.slice(12)).toEqual([127, 0, 0, 1]);
  expect(ipv6ToBytes('not-a-v6')).toBeNull();
});

test('isLoopbackLinkLocalOrUnspecified blocks loopback / link-local / unspecified (v4 + v6 + mapped)', () => {
  for (const ip of [
    '127.0.0.1', // loopback
    '169.254.169.254', // link-local (cloud metadata)
    '0.0.0.0', // unspecified
    '[::1]', // IPv6 loopback (→ 0.0.0.1 via compat, 0/8)
    '[::]', // IPv6 unspecified
    '[fe80::1]', // IPv6 link-local
    '[::ffff:169.254.169.254]', // IPv4-mapped metadata
    '[::ffff:127.0.0.1]', // IPv4-mapped loopback
  ]) {
    expect(isLoopbackLinkLocalOrUnspecified(ip)).toBe(true);
  }
});

test('isLoopbackLinkLocalOrUnspecified deliberately ALLOWS RFC1918 / ULA (LAN webhook targets)', () => {
  // The key difference from isPrivateOrReservedIp: a webhook may point at a LAN device.
  for (const ip of ['10.0.0.1', '172.16.0.1', '192.168.1.50', '100.64.0.1', '[fc00::1]', '[fd00::abcd]']) {
    expect(isLoopbackLinkLocalOrUnspecified(ip)).toBe(false);
    expect(isPrivateOrReservedIp(ip)).toBe(true); // …but the stricter peer-endpoint policy still blocks them
  }
});

test('isLoopbackLinkLocalOrUnspecified allows public and non-IP hosts', () => {
  expect(isLoopbackLinkLocalOrUnspecified('8.8.8.8')).toBe(false);
  expect(isLoopbackLinkLocalOrUnspecified('[2606:4700:4700::1111]')).toBe(false);
  expect(isLoopbackLinkLocalOrUnspecified('example.com')).toBe(false);
});
