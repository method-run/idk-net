import { describe, it, expect, vi } from 'vitest';
import { sendAddressChangeWebhook, type WebhookFetcher } from './webhook-sender.js';

const CHANGED_AT = new Date('2026-05-27T12:00:00Z');

describe('sendAddressChangeWebhook', () => {
  it('POSTs JSON payload to the configured URL', async () => {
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

    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0];
    expect(url).toBe('https://example.com/hook');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual({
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

    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
      address: 'mynode.duckdns.org',
      kind: 'duckdns',
      changed_at: '2026-05-27T12:00:00.000Z',
      previous: { address: '203.0.113.42', kind: 'ip' },
    });
  });

  it('returns ok=true on 2xx', async () => {
    const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: true, status: 204, statusText: 'No Content' }));

    const result = await sendAddressChangeWebhook(
      {
        url: 'https://example.com/hook',
        current: { address: '1.2.3.4', kind: 'ip' },
        previous: null,
      },
      fetcher,
    );

    expect(result).toEqual({ ok: true, status: 204 });
  });

  it('returns ok=false with status on non-2xx', async () => {
    const fetcher = vi.fn<WebhookFetcher>(async () => ({ ok: false, status: 503, statusText: 'Service Unavailable' }));

    const result = await sendAddressChangeWebhook(
      {
        url: 'https://example.com/hook',
        current: { address: '1.2.3.4', kind: 'ip' },
        previous: null,
      },
      fetcher,
    );

    expect(result.ok).toBe(false);
    expect(result.status).toBe(503);
    expect(result.error).toMatch(/503/);
  });

  it('returns ok=false on fetcher exception', async () => {
    const fetcher = vi.fn<WebhookFetcher>(async () => {
      throw new Error('ECONNREFUSED');
    });

    const result = await sendAddressChangeWebhook(
      {
        url: 'https://example.com/hook',
        current: { address: '1.2.3.4', kind: 'ip' },
        previous: null,
      },
      fetcher,
    );

    expect(result.ok).toBe(false);
    expect(result.error).toBe('ECONNREFUSED');
  });
});
