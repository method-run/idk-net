// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// device-key uses non-extractable CryptoKeys, which cannot round-trip fake IndexedDB in
// Node. The lib is mocked, so the test checks the enroll flow, not WebCrypto storage.
vi.mock('../lib/device-key.ts', () => ({
  createDeviceKey: vi.fn(async () => ({}) as CryptoKeyPair),
  exportPublicJwk: vi.fn(async () => '{"kty":"EC","crv":"P-256"}'),
  clearDeviceKey: vi.fn(async () => {}),
}));
vi.mock('../lib/gateway-url.ts', () => ({ setGatewayUrl: vi.fn(async () => {}) }));

// The camera can't run in tests. The fake scanner hands back scanText, as if the
// camera had read it from a QR code.
let scanText = '';
vi.mock('./QrScanner.tsx', () => ({
  QrScanner: ({ onResult }: { onResult: (text: string) => void }) => (
    <button type="button" onClick={() => onResult(scanText)}>
      Fake scan
    </button>
  ),
}));

import { EnrollDevice, _test } from './EnrollDevice.tsx';
import { createDeviceKey, clearDeviceKey } from '../lib/device-key.ts';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.mocked(createDeviceKey).mockClear();
  vi.mocked(clearDeviceKey).mockClear();
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('location', { search: '', origin: 'https://node.example', assign: vi.fn() });
});

afterEach(() => {
  vi.unstubAllGlobals(); // restore fetch + location so nothing leaks into other test files
});

test('enrolls: makes a key, posts the code and the JWK, then reloads into the road screen', async () => {
  fetchMock.mockResolvedValueOnce({ ok: true, json: async () => ({ id: '1' }) } as Response); // /identity/enroll
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => ({ contactCard: { endpoints: ['https://node:8443'] } }),
  } as Response); // /identity

  render(<EnrollDevice />);
  await userEvent.type(screen.getByLabelText('Enrollment code'), 'CODE-123');
  await userEvent.type(screen.getByLabelText('Name for this device'), 'my phone');
  await userEvent.click(screen.getByRole('button', { name: 'Enroll' }));

  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith(
      '/identity/enroll',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('CODE-123'),
      }),
    ),
  );
  expect(createDeviceKey).toHaveBeenCalled();
  await waitFor(() => expect(window.location.assign).toHaveBeenCalledWith('/admin/'));
});

test('on a bad code, forgets the just-generated key and shows the error', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: false,
    json: async () => ({ error: 'Invalid or expired enrollment code' }),
  } as Response);

  render(<EnrollDevice />);
  await userEvent.type(screen.getByLabelText('Enrollment code'), 'BADCODE');
  await userEvent.type(screen.getByLabelText('Name for this device'), 'x');
  await userEvent.click(screen.getByRole('button', { name: 'Enroll' }));

  expect(await screen.findByText(/Invalid or expired/)).toBeInTheDocument();
  expect(clearDeviceKey).toHaveBeenCalled(); // no stray key left behind
});

test('fills in the code from the ?code= query, as a scanned QR code does', () => {
  vi.stubGlobal('location', { search: '?code=SCANNED99', origin: 'https://node.example', assign: vi.fn() });
  render(<EnrollDevice />);
  expect(screen.getByLabelText('Enrollment code')).toHaveValue('SCANNED99');
});

test('with no code in the address, the page asks you to type it', () => {
  render(<EnrollDevice />);
  expect(screen.getByLabelText('Enrollment code')).toHaveValue('');
  expect(screen.getByRole('heading', { name: 'Enroll this device' })).toBeInTheDocument();
});

test('scan the enroll QR code: the code fills in', async () => {
  render(<EnrollDevice />);
  scanText = 'https://192.168.4.35:8444/admin/enroll?code=36hcbNWSVwLU';
  await userEvent.click(screen.getByRole('button', { name: 'Scan the code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));

  expect(screen.getByLabelText('Enrollment code')).toHaveValue('36hcbNWSVwLU');
  expect(screen.queryByRole('alert')).toBeNull();
});

test('scan a QR code that is not an enrollment code: says so, and fills nothing', async () => {
  render(<EnrollDevice />);
  scanText = '{"nickname":"December-B"}';
  await userEvent.click(screen.getByRole('button', { name: 'Scan the code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));

  expect(screen.getByRole('alert')).toHaveTextContent('That QR code is not an enrollment code.');
  expect(screen.getByLabelText('Enrollment code')).toHaveValue('');
});

test('reads a code from an enroll link or a bare code, and nothing else', () => {
  const { codeFromScan } = _test;
  expect(codeFromScan('https://node:8444/admin/enroll?code=ABC123def456')).toBe('ABC123def456');
  expect(codeFromScan('  ABC123def456\n')).toBe('ABC123def456');
  expect(codeFromScan('https://node:8444/admin/peers?code=ABC123def456')).toBeNull();
  expect(codeFromScan('https://node:8444/admin/enroll')).toBeNull();
  expect(codeFromScan('{"nickname":"x"}')).toBeNull();
});
