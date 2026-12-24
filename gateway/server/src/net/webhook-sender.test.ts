import { describe, it, expect, vi } from 'vitest';
import {
  sendAddressChangeWebhook,
  sendRenewalFailedWebhook,
  WEBHOOK_PAYLOAD_VERSION,
  type WebhookFetcher,
} from './webhook-sender.js';

const CHANGED_AT = new Date('2026-05-27T12:00:00Z');

describe('sendAddressChangeWebhook', () => {
  describe('payload shape', () => {
    it('includes version, address, kind, changed_at', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 200, statusText: 'OK' }));

      await sendAddressChangeWebhook(
        {
          url: 'https://example.com/hook',
          current: { address: '203.0.113.42', kind: 'ip' },
          previous: null,
          changedAt: CHANGED_AT,
        },
        fetcher,
      );

      expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
        v: WEBHOOK_PAYLOAD_VERSION,
        event: 'address_changed',
        address: '203.0.113.42',
        kind: 'ip',
        changed_at: '2026-05-27T12:00:00.000Z',
      });
    });

    it('includes previous when supplied', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 200, statusText: 'OK' }));

      await sendAddressChangeWebhook(
        {
          url: 'https://example.com/hook',
          current: { address: 'mynode.duckdns.org', kind: 'duckdns' },
          previous: { address: '203.0.113.42', kind: 'ip' },
          changedAt: CHANGED_AT,
        },
        fetcher,
      );

      expect(JSON.parse(fetcher.mock.calls[0][1].body).previous).toEqual({
        address: '203.0.113.42',
        kind: 'ip',
      });
    });

    it('includes test:true when test flag is set', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 200, statusText: 'OK' }));

      await sendAddressChangeWebhook(
        {
          url: 'https://example.com/hook',
          current: { address: 'test', kind: 'ip' },
          previous: null,
          test: true,
        },
        fetcher,
      );

      expect(JSON.parse(fetcher.mock.calls[0][1].body).test).toBe(true);
    });

    it('omits test field on real fires', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 200, statusText: 'OK' }));

      await sendAddressChangeWebhook(
        {
          url: 'https://example.com/hook',
          current: { address: '1.2.3.4', kind: 'ip' },
          previous: null,
        },
        fetcher,
      );

      expect('test' in JSON.parse(fetcher.mock.calls[0][1].body)).toBe(false);
    });
  });

  describe('headers', () => {
    it('sets Content-Type and User-Agent', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 200, statusText: 'OK' }));

      await sendAddressChangeWebhook(
        {
          url: 'https://example.com/hook',
          current: { address: '1.2.3.4', kind: 'ip' },
          previous: null,
        },
        fetcher,
      );

      expect(fetcher.mock.calls[0][1].headers['Content-Type']).toBe('application/json');
      expect(fetcher.mock.calls[0][1].headers['User-Agent']).toMatch(/^idk-net\//);
    });
  });

  describe('responses', () => {
    it('returns ok=true on 2xx', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 204, statusText: 'No Content' }));

      const result = await sendAddressChangeWebhook(
        { url: 'https://example.com/hook', current: { address: '1.2.3.4', kind: 'ip' }, previous: null },
        fetcher,
      );

      expect(result).toEqual({ ok: true, status: 204 });
    });

    it('returns ok=false with status on non-2xx', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => ({
        ok: false,
        status: 503,
        statusText: 'Service Unavailable',
      }));

      const result = await sendAddressChangeWebhook(
        { url: 'https://example.com/hook', current: { address: '1.2.3.4', kind: 'ip' }, previous: null },
        fetcher,
      );

      expect(result.ok).toBe(false);
      expect(result.status).toBe(503);
      expect(result.error).toMatch(/503/);
    });

    it('returns ok=false on fetcher exception with full message', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => {
        throw new Error('ECONNREFUSED');
      });

      const result = await sendAddressChangeWebhook(
        { url: 'https://example.com/hook', current: { address: '1.2.3.4', kind: 'ip' }, previous: null },
        fetcher,
      );

      expect(result.ok).toBe(false);
      expect(result.error).toBe('ECONNREFUSED');
    });

    it('detects AbortError by name, not by message string', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => {
        const err = new Error('something else entirely');
        err.name = 'AbortError';
        throw err;
      });

      const result = await sendAddressChangeWebhook(
        { url: 'https://example.com/hook', current: { address: '1.2.3.4', kind: 'ip' }, previous: null },
        fetcher,
      );

      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/Timed out/);
    });
  });

  describe('URL safety gate', () => {
    it('refuses to fire at link-local before touching the network', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 200, statusText: 'OK' }));

      const result = await sendAddressChangeWebhook(
        {
          url: 'http://169.254.169.254/latest/meta-data/',
          current: { address: '1.2.3.4', kind: 'ip' },
          previous: null,
        },
        fetcher,
      );

      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/Refusing to fire/);
      expect(fetcher).not.toHaveBeenCalled();
    });

    it('refuses URLs with credentials', async () => {
      const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 200, statusText: 'OK' }));

      const result = await sendAddressChangeWebhook(
        { url: 'https://user:pw@example.com/hook', current: { address: '1.2.3.4', kind: 'ip' }, previous: null },
        fetcher,
      );

      expect(result.ok).toBe(false);
      expect(fetcher).not.toHaveBeenCalled();
    });
  });
});

describe('sendRenewalFailedWebhook', () => {
  it('posts the event, when the current certificate stops working, the error, and when it failed', async () => {
    const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 200, statusText: 'OK' }));

    const result = await sendRenewalFailedWebhook(
      {
        url: 'https://example.com/hook',
        notAfter: new Date('2027-01-21T00:00:00Z'),
        error: 'Rate limited',
        failedAt: CHANGED_AT,
      },
      fetcher,
    );

    expect(result).toEqual({ ok: true, status: 200 });
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      v: WEBHOOK_PAYLOAD_VERSION,
      event: 'letsencrypt_renewal_failed',
      not_after: '2027-01-21T00:00:00.000Z',
      error: 'Rate limited',
      failed_at: '2026-05-27T12:00:00.000Z',
      certificate: 'duckdns_names',
    });
  });

  it("says when the certificate that failed is the one for your apps' public names", async () => {
    const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 200, statusText: 'OK' }));

    await sendRenewalFailedWebhook(
      { url: 'https://example.com/hook', notAfter: new Date(), error: 'x', certificate: 'app_names' },
      fetcher,
    );

    expect(JSON.parse(fetcher.mock.calls[0][1].body).certificate).toBe('app_names');
  });

  it('refuses an unsafe URL before any network traffic', async () => {
    const fetcher = vi.fn<WebhookFetcher>();

    const result = await sendRenewalFailedWebhook(
      { url: 'http://169.254.169.254/latest', notAfter: new Date(), error: 'x' },
      fetcher,
    );

    expect(result.ok).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
