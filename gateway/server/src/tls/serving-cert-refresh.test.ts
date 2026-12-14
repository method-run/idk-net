import { describe, it, expect, vi } from 'vitest';
import type { IdentityService } from '../identity/service.js';
import { createServingCertRefresher } from './serving-cert-refresh.js';

const SILENT_LOG = { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} } as any;
const TLS = { certPem: 'CERT', keyPem: 'KEY', fingerprint: 'ab' };

function fakeService(resigned: boolean[] | (() => Promise<boolean>)) {
  const seen: { lanIp?: string | null }[] = [];
  const service = {
    ensureServingCert: vi.fn(async (options?: { lanIp?: string | null }) => {
      seen.push({ lanIp: options?.lanIp });
      return typeof resigned === 'function' ? resigned() : (resigned.shift() ?? false);
    }),
    getTlsCert: vi.fn(async () => TLS),
  } as unknown as IdentityService;

  return { service, seen };
}

describe('createServingCertRefresher', () => {
  it('gives both doors the new certificate and sends the card, only when it signed a new one', async () => {
    const { service } = fakeService([false, true]);
    const setDoorDefault = vi.fn();
    const onResigned = vi.fn();
    const refresher = createServingCertRefresher({
      identityService: service,
      initialSidecarLanIp: null,
      setDoorDefault,
      onResigned,
      log: SILENT_LOG,
    });

    await refresher.refresh();
    expect(setDoorDefault).not.toHaveBeenCalled();

    await refresher.refresh();
    expect(setDoorDefault).toHaveBeenCalledWith({ cert: 'CERT', key: 'KEY' });
    expect(onResigned).toHaveBeenCalledTimes(1);
  });

  it('asks the sidecar each time, and keeps the last LAN address when an answer fails', async () => {
    const { service, seen } = fakeService([]);
    const answers = ['192.168.1.21', null];
    const refresher = createServingCertRefresher({
      identityService: service,
      getSidecarLanIp: async () => answers.shift() ?? null,
      initialSidecarLanIp: '192.168.1.20',
      setDoorDefault: vi.fn(),
      log: SILENT_LOG,
    });

    await refresher.refresh();
    await refresher.refresh();

    expect(seen.map((s) => s.lanIp)).toEqual(['192.168.1.21', '192.168.1.21']);
  });

  it('never throws, and runs calls one at a time', async () => {
    let running = 0;
    let most = 0;
    const { service } = fakeService(async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      throw new Error('CA key unreadable');
    });
    const refresher = createServingCertRefresher({
      identityService: service,
      initialSidecarLanIp: null,
      setDoorDefault: vi.fn(),
      log: SILENT_LOG,
    });

    await expect(Promise.all([refresher.refresh(), refresher.refresh(), refresher.refresh()])).resolves.toBeDefined();
    expect(most).toBe(1);
  });
});
