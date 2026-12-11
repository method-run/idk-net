import { describe, it, expect } from 'vitest';
import { DEFAULT_LAN_CIDRS, normalizeIp, ipInCidr, isLanCaller, detectLanIp } from './lib.mjs';

describe('normalizeIp', () => {
  it('maps ::1 to 127.0.0.1', () => {
    expect(normalizeIp('::1')).toBe('127.0.0.1');
  });

  it('strips ::ffff: prefix from IPv4-mapped IPv6', () => {
    expect(normalizeIp('::ffff:192.168.1.50')).toBe('192.168.1.50');
  });

  it('passes through plain IPv4', () => {
    expect(normalizeIp('10.0.0.42')).toBe('10.0.0.42');
  });

  it('passes through unrecognized values unchanged', () => {
    expect(normalizeIp('fe80::1')).toBe('fe80::1');
  });
});

describe('ipInCidr', () => {
  it('matches within range', () => {
    expect(ipInCidr('192.168.1.50', '192.168.0.0/16')).toBe(true);
    expect(ipInCidr('10.10.0.5', '10.0.0.0/8')).toBe(true);
    expect(ipInCidr('172.20.0.5', '172.16.0.0/12')).toBe(true);
    expect(ipInCidr('127.0.0.1', '127.0.0.0/8')).toBe(true);
  });

  it('rejects outside range', () => {
    expect(ipInCidr('8.8.8.8', '192.168.0.0/16')).toBe(false);
    expect(ipInCidr('172.32.0.1', '172.16.0.0/12')).toBe(false);
    expect(ipInCidr('11.0.0.1', '10.0.0.0/8')).toBe(false);
  });

  it('rejects malformed CIDR without throwing', () => {
    expect(ipInCidr('127.0.0.1', '127.0.0.0')).toBe(false);
    expect(ipInCidr('127.0.0.1', 'garbage')).toBe(false);
    expect(ipInCidr('127.0.0.1', '127.0.0.0/33')).toBe(false);
    expect(ipInCidr('127.0.0.1', '127.0.0.0/-1')).toBe(false);
  });

  it('rejects non-IPv4 ip', () => {
    expect(ipInCidr('fe80::1', '127.0.0.0/8')).toBe(false);
    expect(ipInCidr('not-an-ip', '127.0.0.0/8')).toBe(false);
  });

  it('boundary: /0 matches everything', () => {
    expect(ipInCidr('8.8.8.8', '0.0.0.0/0')).toBe(true);
  });

  it('boundary: /32 matches exact only', () => {
    expect(ipInCidr('192.168.1.1', '192.168.1.1/32')).toBe(true);
    expect(ipInCidr('192.168.1.2', '192.168.1.1/32')).toBe(false);
  });
});

describe('isLanCaller', () => {
  it('accepts a typical LAN IP under default CIDRs', () => {
    const r = isLanCaller('192.168.1.50', DEFAULT_LAN_CIDRS);
    expect(r.ok).toBe(true);
    expect(r.ip).toBe('192.168.1.50');
  });

  it('accepts IPv4-mapped IPv6 LAN address', () => {
    const r = isLanCaller('::ffff:10.0.0.42', DEFAULT_LAN_CIDRS);
    expect(r.ok).toBe(true);
    expect(r.ip).toBe('10.0.0.42');
  });

  it('accepts IPv6 loopback by normalizing to 127.0.0.1', () => {
    const r = isLanCaller('::1', DEFAULT_LAN_CIDRS);
    expect(r.ok).toBe(true);
    expect(r.ip).toBe('127.0.0.1');
  });

  it('rejects a public internet IP', () => {
    const r = isLanCaller('8.8.8.8', DEFAULT_LAN_CIDRS);
    expect(r.ok).toBe(false);
  });

  it('honors a narrowed CIDR list (only loopback)', () => {
    const r1 = isLanCaller('127.0.0.1', ['127.0.0.0/8']);
    expect(r1.ok).toBe(true);
    const r2 = isLanCaller('192.168.1.1', ['127.0.0.0/8']);
    expect(r2.ok).toBe(false);
  });
});

describe('detectLanIp', () => {
  it('picks the private IPv4, skipping loopback + internal', () => {
    expect(
      detectLanIp({
        lo0: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
        en0: [{ address: '192.168.1.50', family: 'IPv4', internal: false }],
      }),
    ).toBe('192.168.1.50');
  });

  it('prefers 192.168.* over other private ranges (Docker/VPN interfaces)', () => {
    expect(
      detectLanIp({
        docker0: [{ address: '172.17.0.1', family: 'IPv4', internal: false }],
        en0: [{ address: '192.168.7.7', family: 'IPv4', internal: false }],
      }),
    ).toBe('192.168.7.7');
  });

  it('accepts the numeric family form (Node 18+)', () => {
    expect(detectLanIp({ en0: [{ address: '10.1.2.3', family: 4, internal: false }] })).toBe('10.1.2.3');
  });

  it('ignores public and IPv6 addresses', () => {
    expect(
      detectLanIp({
        en0: [
          { address: '8.8.8.8', family: 'IPv4', internal: false },
          { address: 'fe80::1', family: 'IPv6', internal: false },
        ],
      }),
    ).toBe(null);
  });

  it('returns null when there is no network', () => {
    expect(detectLanIp({})).toBe(null);
  });
});
