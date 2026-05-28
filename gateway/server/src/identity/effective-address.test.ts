import { describe, it, expect } from 'vitest';
import { computeEffectiveAddress, isAddressChange } from './effective-address.js';

const NOW = new Date('2026-05-27T12:00:00Z');

describe('computeEffectiveAddress', () => {
  it('returns DuckDNS when configured + last_success recent', () => {
    expect(
      computeEffectiveAddress({
        duckdnsHostname: 'mynode',
        duckdnsLastSuccessAt: new Date(NOW.getTime() - 60_000),
        detectedIp: '203.0.113.42',
        now: NOW,
      }),
    ).toEqual({ address: 'mynode.duckdns.org', kind: 'duckdns' });
  });

  it('falls back to IP when DuckDNS hasn\'t succeeded recently', () => {
    expect(
      computeEffectiveAddress({
        duckdnsHostname: 'mynode',
        duckdnsLastSuccessAt: new Date(NOW.getTime() - 20 * 60 * 1000),
        detectedIp: '203.0.113.42',
        now: NOW,
      }),
    ).toEqual({ address: '203.0.113.42', kind: 'ip' });
  });

  it('falls back to IP when DuckDNS has never succeeded', () => {
    expect(
      computeEffectiveAddress({
        duckdnsHostname: 'mynode',
        duckdnsLastSuccessAt: null,
        detectedIp: '203.0.113.42',
        now: NOW,
      }),
    ).toEqual({ address: '203.0.113.42', kind: 'ip' });
  });

  it('uses IP when DuckDNS not configured', () => {
    expect(
      computeEffectiveAddress({
        duckdnsHostname: null,
        duckdnsLastSuccessAt: null,
        detectedIp: '203.0.113.42',
        now: NOW,
      }),
    ).toEqual({ address: '203.0.113.42', kind: 'ip' });
  });

  it('returns null when neither DuckDNS nor IP available', () => {
    expect(
      computeEffectiveAddress({
        duckdnsHostname: null,
        duckdnsLastSuccessAt: null,
        detectedIp: null,
        now: NOW,
      }),
    ).toBeNull();
  });

  it('boundary: exactly 10 min old DuckDNS still counts as working', () => {
    expect(
      computeEffectiveAddress({
        duckdnsHostname: 'mynode',
        duckdnsLastSuccessAt: new Date(NOW.getTime() - 10 * 60 * 1000),
        detectedIp: '203.0.113.42',
        now: NOW,
      })?.kind,
    ).toBe('duckdns');
  });

  it('boundary: 10 min + 1ms triggers IP fallback', () => {
    expect(
      computeEffectiveAddress({
        duckdnsHostname: 'mynode',
        duckdnsLastSuccessAt: new Date(NOW.getTime() - (10 * 60 * 1000 + 1)),
        detectedIp: '203.0.113.42',
        now: NOW,
      })?.kind,
    ).toBe('ip');
  });
});

describe('isAddressChange', () => {
  it('false when both null', () => {
    expect(isAddressChange(null, null)).toBe(false);
  });

  it('true when previous null, current set', () => {
    expect(isAddressChange(null, { address: '1.2.3.4', kind: 'ip' })).toBe(true);
  });

  it('true when previous set, current null', () => {
    expect(isAddressChange({ address: '1.2.3.4', kind: 'ip' }, null)).toBe(true);
  });

  it('false when address+kind both match', () => {
    expect(
      isAddressChange(
        { address: '1.2.3.4', kind: 'ip' },
        { address: '1.2.3.4', kind: 'ip' },
      ),
    ).toBe(false);
  });

  it('true when address changes (IP rotation)', () => {
    expect(
      isAddressChange(
        { address: '1.2.3.4', kind: 'ip' },
        { address: '5.6.7.8', kind: 'ip' },
      ),
    ).toBe(true);
  });

  it('true when kind changes (IP → DuckDNS recovery)', () => {
    expect(
      isAddressChange(
        { address: '1.2.3.4', kind: 'ip' },
        { address: 'mynode.duckdns.org', kind: 'duckdns' },
      ),
    ).toBe(true);
  });

  it('true when kind changes (DuckDNS → IP fallback)', () => {
    expect(
      isAddressChange(
        { address: 'mynode.duckdns.org', kind: 'duckdns' },
        { address: '5.6.7.8', kind: 'ip' },
      ),
    ).toBe(true);
  });
});
