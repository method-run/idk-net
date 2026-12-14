import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { IdentityService } from './service.js';

const updateDuckdnsRecord = vi.fn();
vi.mock('../net/duckdns.js', () => ({ updateDuckdnsRecord: (...args: unknown[]) => updateDuckdnsRecord(...args) }));

const { _test } = await import('./connectivity-loop.js');
const { maybeUpdateDuckdnsAdmin } = _test;

const SILENT_LOG = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;

function fakeService() {
  const checks: { success: boolean; ip?: string; error?: string }[] = [];
  const service = {
    async recordDuckdnsAdminCheck(result: { success: boolean; ip?: string; error?: string }) {
      checks.push(result);
    },
  } as unknown as IdentityService;

  return { service, checks };
}

const CONFIG = { hostname: 'mynode', adminHostname: 'mynode-admin', token: 't' };

describe('maybeUpdateDuckdnsAdmin', () => {
  beforeEach(() => updateDuckdnsRecord.mockReset());

  it('points the admin name at the LAN address and records it', async () => {
    updateDuckdnsRecord.mockResolvedValue({ ok: true, status: 'OK', rawResponse: 'OK' });
    const { service, checks } = fakeService();

    await maybeUpdateDuckdnsAdmin(service, SILENT_LOG, CONFIG, async () => '192.168.1.20');

    expect(updateDuckdnsRecord).toHaveBeenCalledWith({ hostname: 'mynode-admin', token: 't', ip: '192.168.1.20' });
    expect(checks).toEqual([{ success: true, ip: '192.168.1.20' }]);
  });

  it('does nothing without a admin name', async () => {
    const { service, checks } = fakeService();

    await maybeUpdateDuckdnsAdmin(service, SILENT_LOG, { ...CONFIG, adminHostname: null }, async () => '192.168.1.20');

    expect(updateDuckdnsRecord).not.toHaveBeenCalled();
    expect(checks).toEqual([]);
  });

  it('records an error, and calls nobody, when the node does not know its LAN address', async () => {
    const { service, checks } = fakeService();

    await maybeUpdateDuckdnsAdmin(service, SILENT_LOG, CONFIG, async () => null);

    expect(updateDuckdnsRecord).not.toHaveBeenCalled();
    expect(checks[0].error).toMatch(/LAN address/);
  });

  it('records what Duck DNS replied when it refuses, and the message when the call fails', async () => {
    const { service, checks } = fakeService();
    updateDuckdnsRecord.mockResolvedValueOnce({ ok: false, status: 'KO', rawResponse: 'KO' });
    updateDuckdnsRecord.mockRejectedValueOnce(new Error('timeout'));

    await maybeUpdateDuckdnsAdmin(service, SILENT_LOG, CONFIG, async () => '192.168.1.20');
    await maybeUpdateDuckdnsAdmin(service, SILENT_LOG, CONFIG, async () => '192.168.1.20');

    expect(checks).toEqual([
      { success: false, error: 'Duck DNS replied: KO' },
      { success: false, error: 'timeout' },
    ]);
  });
});
