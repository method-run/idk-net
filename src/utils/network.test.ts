import { describe, it, expect } from 'vitest';
import { isPrivateIp } from './network';

describe('isPrivateIp', () => {
  describe('localhost', () => {
    it('returns true for 127.0.0.1', () => {
      expect(isPrivateIp('127.0.0.1')).toBe(true);
    });

    it('returns true for ::1 (IPv6 localhost)', () => {
      expect(isPrivateIp('::1')).toBe(true);
    });

    it('returns true for localhost string', () => {
      expect(isPrivateIp('localhost')).toBe(true);
    });
  });

  describe('private ranges', () => {
    it('returns true for 10.x.x.x range', () => {
      expect(isPrivateIp('10.0.0.1')).toBe(true);
      expect(isPrivateIp('10.255.255.255')).toBe(true);
    });

    it('returns true for 172.16-31.x.x range', () => {
      expect(isPrivateIp('172.16.0.1')).toBe(true);
      expect(isPrivateIp('172.31.255.255')).toBe(true);
    });

    it('returns false for 172.15.x.x and 172.32.x.x (outside private range)', () => {
      expect(isPrivateIp('172.15.0.1')).toBe(false);
      expect(isPrivateIp('172.32.0.1')).toBe(false);
    });

    it('returns true for 192.168.x.x range', () => {
      expect(isPrivateIp('192.168.0.1')).toBe(true);
      expect(isPrivateIp('192.168.255.255')).toBe(true);
    });

    it('returns true for 169.254.x.x (link-local)', () => {
      expect(isPrivateIp('169.254.1.1')).toBe(true);
    });
  });

  describe('public IPs', () => {
    it('returns false for public IP addresses', () => {
      expect(isPrivateIp('8.8.8.8')).toBe(false);
      expect(isPrivateIp('1.1.1.1')).toBe(false);
      expect(isPrivateIp('203.0.113.1')).toBe(false);
    });
  });

  describe('IPv4-mapped IPv6', () => {
    it('handles ::ffff: prefix for private IPs', () => {
      expect(isPrivateIp('::ffff:192.168.1.1')).toBe(true);
      expect(isPrivateIp('::ffff:10.0.0.1')).toBe(true);
    });

    it('handles ::ffff: prefix for public IPs', () => {
      expect(isPrivateIp('::ffff:8.8.8.8')).toBe(false);
    });
  });

  describe('edge cases', () => {
    it('returns false for invalid IP formats', () => {
      expect(isPrivateIp('not-an-ip')).toBe(false);
      expect(isPrivateIp('')).toBe(false);
      expect(isPrivateIp('256.1.1.1')).toBe(false);
      expect(isPrivateIp('192.168.1')).toBe(false);
    });
  });
});
