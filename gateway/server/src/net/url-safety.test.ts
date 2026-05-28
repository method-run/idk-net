import { describe, it, expect } from 'vitest';
import { validateWebhookUrl } from './url-safety.js';

describe('validateWebhookUrl', () => {
  describe('accepts', () => {
    it('public https URL', () => {
      expect(validateWebhookUrl('https://example.com/hook').ok).toBe(true);
    });

    it('public http URL', () => {
      expect(validateWebhookUrl('http://example.com/hook').ok).toBe(true);
    });

    it('loopback URL (admin local script integration)', () => {
      expect(validateWebhookUrl('http://127.0.0.1:8080/hook').ok).toBe(true);
    });

    it('localhost hostname (admin local script integration)', () => {
      expect(validateWebhookUrl('http://localhost:8080/hook').ok).toBe(true);
    });

    it('RFC1918 (LAN dashboard / NAS)', () => {
      expect(validateWebhookUrl('http://192.168.1.50:9000/api').ok).toBe(true);
    });

    it('URL with query string', () => {
      expect(validateWebhookUrl('https://hooks.slack.com/services/T01/B02/secret?x=1').ok).toBe(true);
    });
  });

  describe('rejects', () => {
    it('URL with username', () => {
      const result = validateWebhookUrl('https://user@example.com/hook');
      expect(result.ok).toBe(false);
      expect((result as { ok: false; reason: string }).reason).toMatch(/username or password/);
    });

    it('URL with password', () => {
      const result = validateWebhookUrl('https://user:secret@example.com/hook');
      expect(result.ok).toBe(false);
      expect((result as { ok: false; reason: string }).reason).toMatch(/username or password/);
    });

    it('URL using userinfo as SSRF disguise', () => {
      // new URL('https://attacker.com@127.0.0.1/') has hostname=127.0.0.1.
      // The userinfo block makes this look benign, but the actual target is loopback.
      // We reject because of the userinfo (the more specific error); the underlying
      // SSRF reading would also be sketchy.
      const result = validateWebhookUrl('https://attacker.com@127.0.0.1/');
      expect(result.ok).toBe(false);
    });

    it('AWS IMDS by IP', () => {
      const result = validateWebhookUrl('http://169.254.169.254/latest/meta-data/');
      expect(result.ok).toBe(false);
      expect((result as { ok: false; reason: string }).reason).toMatch(/reserved/);
    });

    it('GCP metadata by hostname', () => {
      const result = validateWebhookUrl('http://metadata.google.internal/computeMetadata/v1/');
      expect(result.ok).toBe(false);
      expect((result as { ok: false; reason: string }).reason).toMatch(/metadata service/);
    });

    it('Alibaba metadata IP', () => {
      const result = validateWebhookUrl('http://100.100.100.200/');
      expect(result.ok).toBe(false);
    });

    it('0.0.0.0 unspecified', () => {
      const result = validateWebhookUrl('http://0.0.0.0/hook');
      expect(result.ok).toBe(false);
      expect((result as { ok: false; reason: string }).reason).toMatch(/reserved/);
    });

    it('ftp scheme', () => {
      const result = validateWebhookUrl('ftp://example.com/');
      expect(result.ok).toBe(false);
      expect((result as { ok: false; reason: string }).reason).toMatch(/http or https/);
    });

    it('javascript URL', () => {
      const result = validateWebhookUrl('javascript:alert(1)');
      expect(result.ok).toBe(false);
    });

    it('malformed URL', () => {
      const result = validateWebhookUrl('not a url');
      expect(result.ok).toBe(false);
    });

    it('URL with control characters (CR/LF log injection)', () => {
      const result = validateWebhookUrl('https://example.com/hook\r\nX-Injected:');
      expect(result.ok).toBe(false);
      expect((result as { ok: false; reason: string }).reason).toMatch(/control characters/);
    });

    it('NUL byte', () => {
      const result = validateWebhookUrl('https://example.com/hook\x00');
      expect(result.ok).toBe(false);
    });
  });
});
