import { describe, test, expect } from 'vitest';
import { adminPageOrigin, createAdminOriginReader } from './admin-page.js';

describe("the admin page's origin", () => {
  test('names the port only when it is not 443', () => {
    expect(adminPageOrigin('Alice-Admin', 443)).toBe('https://alice-admin.duckdns.org');
    expect(adminPageOrigin('alice-admin', 8443)).toBe('https://alice-admin.duckdns.org:8443');
    expect(adminPageOrigin(null, 443)).toBeNull();
  });

  test('comes from the admin name in the easy mode, and is null without it', async () => {
    const withName = createAdminOriginReader(
      { getEasyModeConfig: async () => ({ hostname: 'alice', adminHostname: 'alice-admin', token: 't' }) },
      443,
    );
    const privateMode = createAdminOriginReader({ getEasyModeConfig: async () => null }, 443);

    expect(await withName()).toBe('https://alice-admin.duckdns.org');
    expect(await privateMode()).toBeNull();
  });
});
