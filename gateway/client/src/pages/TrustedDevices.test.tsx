// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }));

import { TrustedDevices } from './TrustedDevices.tsx';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals(); // restore fetch so nothing leaks into other test files
});

function res(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

test('lists enrolled devices', async () => {
  fetchMock.mockResolvedValueOnce(res([{ id: '1', nickname: 'my phone', status: 'active', enrolledAt: '2026-01-01', lastSeenAt: null }]));
  render(<TrustedDevices />);
  expect(await screen.findByText('my phone')).toBeInTheDocument();
});

test('issuing a code shows the code and a QR', async () => {
  fetchMock.mockResolvedValueOnce(res([]));                                                     // load
  fetchMock.mockResolvedValueOnce(res({ code: 'ABC123XYZ', expiresAt: new Date().toISOString() }, true, 201)); // issue
  render(<TrustedDevices />);
  await screen.findByText('No devices enrolled yet.');

  await userEvent.click(screen.getByRole('button', { name: 'Issue enrollment code' }));

  expect(await screen.findByText('ABC123XYZ')).toBeInTheDocument();
  expect(await screen.findByRole('img', { name: 'Enrollment code QR' })).toBeInTheDocument();
});

test('revoke calls the revoke endpoint then reloads the list', async () => {
  fetchMock.mockResolvedValueOnce(res([{ id: 'dev1', nickname: 'phone', status: 'active', enrolledAt: '2026-01-01', lastSeenAt: null }])); // load
  fetchMock.mockResolvedValueOnce(res({ ok: true }));  // revoke
  fetchMock.mockResolvedValueOnce(res([]));            // reload
  render(<TrustedDevices />);

  await userEvent.click(await screen.findByRole('button', { name: 'Revoke' }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/identity/devices/dev1/revoke', { method: 'POST' }));
});
