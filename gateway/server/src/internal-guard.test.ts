import { test, expect } from 'vitest';
import { isInternalCaller, _test } from './internal-guard.js';

const { ipInCidr, cidrGatewayAddress } = _test;

test('ipInCidr matches IP within range', () => {
  expect(ipInCidr('10.10.0.5', '10.10.0.0/24')).toBe(true);
  expect(ipInCidr('10.10.0.255', '10.10.0.0/24')).toBe(true);
});

test('ipInCidr rejects IP outside range', () => {
  expect(ipInCidr('10.10.1.1', '10.10.0.0/24')).toBe(false);
  expect(ipInCidr('192.168.1.1', '10.10.0.0/24')).toBe(false);
});

test('ipInCidr handles /8 range', () => {
  expect(ipInCidr('127.0.0.1', '127.0.0.0/8')).toBe(true);
  expect(ipInCidr('127.255.255.255', '127.0.0.0/8')).toBe(true);
  expect(ipInCidr('128.0.0.1', '127.0.0.0/8')).toBe(false);
});

test('isInternalCaller allows loopback by default', () => {
  expect(isInternalCaller('127.0.0.1')).toBe(true);
  expect(isInternalCaller('127.0.0.2')).toBe(true);
});

test('isInternalCaller rejects non-loopback without allowed CIDRs', () => {
  expect(isInternalCaller('10.10.0.5')).toBe(false);
  expect(isInternalCaller('192.168.1.1')).toBe(false);
});

test('isInternalCaller allows configured CIDR', () => {
  expect(isInternalCaller('10.10.0.5', ['10.10.0.0/24'])).toBe(true);
});

test('isInternalCaller rejects IP outside configured CIDR', () => {
  expect(isInternalCaller('192.168.1.1', ['10.10.0.0/24'])).toBe(false);
});

test('ipInCidr returns false for malformed input', () => {
  expect(ipInCidr('10.10.0.5', '10.10.0.0')).toBe(false);
  expect(ipInCidr('10.10.0.5', 'not-a-cidr')).toBe(false);
  expect(ipInCidr('', '10.10.0.0/24')).toBe(false);
});

test('isInternalCaller allows IPv6 loopback', () => {
  expect(isInternalCaller('::1')).toBe(true);
});

test('isInternalCaller handles IPv4-mapped IPv6 addresses', () => {
  expect(isInternalCaller('::ffff:127.0.0.1')).toBe(true);
  expect(isInternalCaller('::ffff:10.10.0.5', ['10.10.0.0/24'])).toBe(true);
  expect(isInternalCaller('::ffff:192.168.1.1')).toBe(false);
});

test('isInternalCaller rejects the CIDR gateway address but allows real containers', () => {
  // 10.10.0.1 is the Docker bridge gateway; external traffic can be spoofed to it
  // under the userland proxy, so it must not count as internal.
  expect(isInternalCaller('10.10.0.1', ['10.10.0.0/24'])).toBe(false);
  expect(isInternalCaller('::ffff:10.10.0.1', ['10.10.0.0/24'])).toBe(false);
  // Actual service containers in the range are still allowed.
  expect(isInternalCaller('10.10.0.30', ['10.10.0.0/24'])).toBe(true);
});

test('cidrGatewayAddress computes network base + 1', () => {
  expect(cidrGatewayAddress('10.10.0.0/24')).toBe('10.10.0.1');
  expect(cidrGatewayAddress('172.18.0.0/16')).toBe('172.18.0.1');
  expect(cidrGatewayAddress('not-a-cidr')).toBe('');
});
