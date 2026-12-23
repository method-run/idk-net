import { expect, test } from 'vitest';
import { TUNNEL_NAME_MAX, tunnelFileName, tunnelName } from './tunnel-file-name.ts';

test('the file name is a tunnel name that every WireGuard app accepts', () => {
  expect(tunnelFileName('Pixel')).toBe('idk-pixel.conf');
  expect(tunnelFileName("Bao's iPad Pro")).toBe('idk-bao-s-ipad.conf');
  expect(tunnelFileName('  MacBook Air (work)  ')).toBe('idk-macbook-air.conf');
  expect(tunnelFileName('📱')).toBe('idk-device.conf');
});

test('the tunnel name, without .conf, is at most 15 characters', () => {
  for (const name of ['a', 'Pixel 9 Pro XL with a long name', 'x'.repeat(64)]) {
    expect(tunnelName(name).length, name).toBeLessThanOrEqual(TUNNEL_NAME_MAX);
    expect(tunnelFileName(name)).toBe(`${tunnelName(name)}.conf`);
  }
});
