import { describe, it, expect, vi } from 'vitest';
import { runWebhookTick, _test, type WebhookSender } from './webhook-tick.js';
import type { IdentityService, WebhookState } from './service.js';

const SILENT_LOG = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
  trace: () => {},
  fatal: () => {},
  child: () => SILENT_LOG,
  level: 'info',
  silent: () => {},
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any;

function createMockIdentityService(initial: WebhookState): {
  service: IdentityService;
  recordedFires: Array<{ address?: string; kind?: string; error: string | null }>;
} {
  let state = initial;
  const recordedFires: Array<{ address?: string; kind?: string; error: string | null }> = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const service = {
    async getWebhookState() {
      return state;
    },
    async recordWebhookFire(data: { address?: string; kind?: string; error: string | null }) {
      recordedFires.push(data);

      // Mirror the real db's "only advance cursor on success" semantics so
      // downstream tests can assert against state changes too.
      if (data.error === null && data.address !== undefined && data.kind !== undefined) {
        state = { ...state, lastAddress: data.address, lastKind: data.kind };
      }

      state = { ...state, lastError: data.error };
    },
  } as IdentityService;

  return { service, recordedFires };
}

describe('runWebhookTick', () => {
  it('no-ops when no webhook URL configured', async () => {
    const { service } = createMockIdentityService({
      url: null,
      lastFiredAt: null,
      lastError: null,
      lastAddress: null,
      lastKind: null,
    });
    const sendWebhook = vi.fn<WebhookSender>(async () => ({ ok: true, status: 200 }));

    await runWebhookTick(service, SILENT_LOG, sendWebhook, {
      duckdnsHostname: null,
      duckdnsLastSuccessAt: null,
      detectedIp: '1.2.3.4',
    });

    expect(sendWebhook).not.toHaveBeenCalled();
  });

  it('no-ops on no-change (previous matches current)', async () => {
    const { service, recordedFires } = createMockIdentityService({
      url: 'https://example.com/hook',
      lastFiredAt: new Date(),
      lastError: null,
      lastAddress: '1.2.3.4',
      lastKind: 'ip',
    });
    const sendWebhook = vi.fn<WebhookSender>(async () => ({ ok: true, status: 200 }));

    await runWebhookTick(service, SILENT_LOG, sendWebhook, {
      duckdnsHostname: null,
      duckdnsLastSuccessAt: null,
      detectedIp: '1.2.3.4',
    });

    expect(sendWebhook).not.toHaveBeenCalled();
    expect(recordedFires).toHaveLength(0);
  });

  it('no-ops on known→unknown transitions (effective=null)', async () => {
    const { service, recordedFires } = createMockIdentityService({
      url: 'https://example.com/hook',
      lastFiredAt: new Date(),
      lastError: null,
      lastAddress: '1.2.3.4',
      lastKind: 'ip',
    });
    const sendWebhook = vi.fn<WebhookSender>(async () => ({ ok: true, status: 200 }));

    await runWebhookTick(service, SILENT_LOG, sendWebhook, {
      duckdnsHostname: null,
      duckdnsLastSuccessAt: null,
      detectedIp: null,
    });

    expect(sendWebhook).not.toHaveBeenCalled();
    expect(recordedFires).toHaveLength(0);
  });

  it('fires + records cursor advance on change to IP (first fire, no previous)', async () => {
    const { service, recordedFires } = createMockIdentityService({
      url: 'https://example.com/hook',
      lastFiredAt: null,
      lastError: null,
      lastAddress: null,
      lastKind: null,
    });
    const sendWebhook = vi.fn<WebhookSender>(async () => ({ ok: true, status: 200 }));

    await runWebhookTick(service, SILENT_LOG, sendWebhook, {
      duckdnsHostname: null,
      duckdnsLastSuccessAt: null,
      detectedIp: '1.2.3.4',
    });

    expect(sendWebhook).toHaveBeenCalledTimes(1);
    expect(sendWebhook.mock.calls[0][0].current).toEqual({ address: '1.2.3.4', kind: 'ip' });
    expect(sendWebhook.mock.calls[0][0].previous).toBeNull();
    expect(recordedFires).toEqual([{ address: '1.2.3.4', kind: 'ip', error: null }]);
  });

  it('fires + records cursor advance on IP rotation', async () => {
    const { service, recordedFires } = createMockIdentityService({
      url: 'https://example.com/hook',
      lastFiredAt: new Date(),
      lastError: null,
      lastAddress: '1.2.3.4',
      lastKind: 'ip',
    });
    const sendWebhook = vi.fn<WebhookSender>(async () => ({ ok: true, status: 200 }));

    await runWebhookTick(service, SILENT_LOG, sendWebhook, {
      duckdnsHostname: null,
      duckdnsLastSuccessAt: null,
      detectedIp: '5.6.7.8',
    });

    expect(sendWebhook).toHaveBeenCalledTimes(1);
    expect(sendWebhook.mock.calls[0][0].current).toEqual({ address: '5.6.7.8', kind: 'ip' });
    expect(sendWebhook.mock.calls[0][0].previous).toEqual({ address: '1.2.3.4', kind: 'ip' });
    expect(recordedFires).toEqual([{ address: '5.6.7.8', kind: 'ip', error: null }]);
  });

  it('records error WITHOUT advancing cursor on failure (so next tick retries)', async () => {
    const { service, recordedFires } = createMockIdentityService({
      url: 'https://example.com/hook',
      lastFiredAt: new Date(),
      lastError: null,
      lastAddress: '1.2.3.4',
      lastKind: 'ip',
    });
    const sendWebhook = vi.fn<WebhookSender>(async () => ({ ok: false, error: 'connection refused' }));

    await runWebhookTick(service, SILENT_LOG, sendWebhook, {
      duckdnsHostname: null,
      duckdnsLastSuccessAt: null,
      detectedIp: '5.6.7.8',
    });

    expect(sendWebhook).toHaveBeenCalledTimes(1);
    // recordWebhookFire records the error but should NOT include address/kind,
    // so the persistence layer skips advancing the cursor.
    expect(recordedFires).toEqual([
      { address: '5.6.7.8', kind: 'ip', error: 'connection refused' },
    ]);
    // Service-level state-mirror only advances on success — verify the cursor stays.
    const state = await service.getWebhookState();
    expect(state.lastAddress).toBe('1.2.3.4');
    expect(state.lastKind).toBe('ip');
    expect(state.lastError).toBe('connection refused');
  });

  it('fires on duckdns→ip fallback', async () => {
    const { service } = createMockIdentityService({
      url: 'https://example.com/hook',
      lastFiredAt: new Date(),
      lastError: null,
      lastAddress: 'mynode.duckdns.org',
      lastKind: 'duckdns',
    });
    const sendWebhook = vi.fn<WebhookSender>(async () => ({ ok: true, status: 200 }));

    await runWebhookTick(service, SILENT_LOG, sendWebhook, {
      duckdnsHostname: 'mynode',
      duckdnsLastSuccessAt: new Date(Date.now() - 20 * 60 * 1000),
      detectedIp: '1.2.3.4',
    });

    expect(sendWebhook.mock.calls[0][0].current).toEqual({ address: '1.2.3.4', kind: 'ip' });
    expect(sendWebhook.mock.calls[0][0].previous).toEqual({
      address: 'mynode.duckdns.org',
      kind: 'duckdns',
    });
  });

  it('fires on ip→duckdns recovery', async () => {
    const { service } = createMockIdentityService({
      url: 'https://example.com/hook',
      lastFiredAt: new Date(),
      lastError: null,
      lastAddress: '1.2.3.4',
      lastKind: 'ip',
    });
    const sendWebhook = vi.fn<WebhookSender>(async () => ({ ok: true, status: 200 }));

    await runWebhookTick(service, SILENT_LOG, sendWebhook, {
      duckdnsHostname: 'mynode',
      duckdnsLastSuccessAt: new Date(Date.now() - 60_000),
      detectedIp: '1.2.3.4',
    });

    expect(sendWebhook.mock.calls[0][0].current).toEqual({
      address: 'mynode.duckdns.org',
      kind: 'duckdns',
    });
    expect(sendWebhook.mock.calls[0][0].previous).toEqual({
      address: '1.2.3.4',
      kind: 'ip',
    });
  });
});

describe('safeUrlForLog', () => {
  it('returns host portion only (hides path containing secret)', () => {
    expect(_test.safeUrlForLog('https://hooks.slack.com/services/T01/B02/SECRET'))
      .toBe('hooks.slack.com');
  });

  it('falls back to placeholder for unparseable input', () => {
    expect(_test.safeUrlForLog('garbage')).toBe('<unparseable>');
  });
});
