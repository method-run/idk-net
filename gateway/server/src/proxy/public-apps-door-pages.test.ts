import { describe, test, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  CHECK_PATH,
  PWA_KEY_STORE,
  checkPage,
  codeFromScan,
  escapeHtml,
  safeTrustNext,
  scriptValue,
  trustPage,
} from './public-apps-door-pages.js';

const clientFile = (path: string) => readFileSync(new URL(`../../../client/src/lib/${path}`, import.meta.url), 'utf8');

describe('values written into the pages', () => {
  test('scriptValue escapes what could end a script or a line', () => {
    const out = scriptValue('</script><b>&\u2028\u2029');

    expect(out).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(out)).toBe('</script><b>&\u2028\u2029');
  });

  test('escapeHtml escapes markup and quotes', () => {
    expect(escapeHtml(`<a href="x">'&`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;');
  });

  test('a page has one script, under its nonce', () => {
    for (const page of [checkPage('n0nce'), trustPage('n0nce', `${CHECK_PATH}?a=1`)]) {
      expect(page).toMatch(/^<!doctype html><html lang="en">/);
      expect(page.match(/<script/g)).toHaveLength(1);
      expect(page).toContain('<script nonce="n0nce">');
      expect(page).toContain('role="status"');
    }
  });
});

describe('safeTrustNext', () => {
  test.each([
    [CHECK_PATH, CHECK_PATH],
    [`${CHECK_PATH}?host=a.example&next=%2Fx+y`, `${CHECK_PATH}?host=a.example&next=%2Fx+y`],
    [`${CHECK_PATH}x`, null],
    ['/', null],
    [`${CHECK_PATH}?a=</script>`, null],
    [`${CHECK_PATH}?a="b"`, null],
    [`${CHECK_PATH}?a=\r\n`, null],
    [`${CHECK_PATH}?${'a'.repeat(3000)}`, null],
    [undefined, null],
  ])('safeTrustNext(%#)', (next, expected) => {
    expect(safeTrustNext(next)).toBe(expected);
  });
});

describe('codeFromScan', () => {
  test.each([
    ['ABC123xyz_-', 'ABC123xyz_-'],
    ['  ABC123xyz  ', 'ABC123xyz'],
    ['https://192.168.1.20:8444/admin/enroll?code=ABC123', 'ABC123'],
    ['https://alice.duckdns.org/.idk-door/trust?code=ABC123', 'ABC123'],
    ['https://alice.duckdns.org/.idk-door/trust', null],
    ['https://evil.example/login?code=ABC123', null],
    ['javascript:alert(1)//enroll?code=x', null],
    ['hello world', null],
    ['', null],
  ])('codeFromScan(%j) is %j', (text, expected) => {
    expect(codeFromScan(text)).toBe(expected);
  });

  test('works the same when written into the page', () => {
    const inPage = new Function(`return (${codeFromScan.toString()});`)() as typeof codeFromScan;

    expect(inPage('https://alice.duckdns.org/.idk-door/trust?code=ABC123')).toBe('ABC123');
    expect(trustPage('n', null)).toContain(codeFromScan.toString());
  });
});

describe('the key store names', () => {
  test('match the admin page', () => {
    const idb = clientFile('idb.ts');
    const deviceKey = clientFile('device-key.ts');

    expect(idb).toContain(`const DB_NAME = '${PWA_KEY_STORE.dbName}';`);
    expect(idb).toContain(`const DB_VERSION = ${PWA_KEY_STORE.dbVersion};`);
    expect(idb).toContain(`const STORES: IdbStore[] = [${PWA_KEY_STORE.stores.map((n) => `'${n}'`).join(', ')}];`);
    expect(deviceKey).toContain(`const CREDENTIAL_KEY = '${PWA_KEY_STORE.keyName}';`);
    expect(deviceKey).toContain(`idbGet<CryptoKeyPair>('${PWA_KEY_STORE.keyStore}', CREDENTIAL_KEY)`);
  });
});
