// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }));

// The enroll steps have their own tests through the enroll page. Here they only report success.
vi.mock('../lib/enroll.ts', () => ({ enrollThisDevice: vi.fn(async () => ({ ok: true })) }));

import { TrustedDevices } from './TrustedDevices.tsx';
import { enrollThisDevice } from '../lib/enroll.ts';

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
  fetchMock.mockResolvedValueOnce(
    res([{ id: '1', nickname: 'my phone', status: 'active', enrolledAt: '2026-01-01', lastSeenAt: null }]),
  );
  render(<TrustedDevices />);
  expect(await screen.findByText('my phone')).toBeInTheDocument();
});

test('issuing a code shows the code and a QR', async () => {
  fetchMock.mockResolvedValueOnce(res([])); // load
  fetchMock.mockResolvedValueOnce(res({ code: 'ABC123XYZ', expiresAt: new Date().toISOString() }, true, 201)); // issue
  render(<TrustedDevices />);
  await screen.findByText('No devices enrolled yet.');

  await userEvent.click(screen.getByRole('button', { name: 'Issue enrollment code' }));

  expect(await screen.findByText('ABC123XYZ')).toBeInTheDocument();
  expect(await screen.findByRole('img', { name: 'Enrollment code QR' })).toBeInTheDocument();
});

test('revoke removes the device, because a revoked device can not be trusted again', async () => {
  fetchMock.mockResolvedValueOnce(
    res([{ id: 'dev1', nickname: 'phone', status: 'active', enrolledAt: '2026-01-01', lastSeenAt: null }]),
  ); // load
  fetchMock.mockResolvedValueOnce(res({ ok: true })); // remove
  fetchMock.mockResolvedValueOnce(res([])); // reload
  render(<TrustedDevices />);

  await userEvent.click(await screen.findByRole('button', { name: 'Revoke phone' }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/identity/devices/dev1', { method: 'DELETE' }));
  expect(await screen.findByText('No devices enrolled yet.')).toBeInTheDocument();
});

test('a device revoked before removal existed gets a Remove button', async () => {
  fetchMock.mockResolvedValueOnce(
    res([{ id: 'old', nickname: 'old phone', status: 'revoked', enrolledAt: '2026-01-01', lastSeenAt: null }]),
  );
  fetchMock.mockResolvedValueOnce(res({ ok: true }));
  fetchMock.mockResolvedValueOnce(res([]));
  render(<TrustedDevices />);

  await userEvent.click(await screen.findByRole('button', { name: 'Remove old phone' }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/identity/devices/old', { method: 'DELETE' }));
});

async function issueCode() {
  fetchMock.mockResolvedValueOnce(res([]));
  fetchMock.mockResolvedValueOnce(res({ code: 'ABC123XYZ', expiresAt: new Date().toISOString() }, true, 201));
  render(<TrustedDevices />);
  await screen.findByText('No devices enrolled yet.');
  await userEvent.click(screen.getByRole('button', { name: 'Issue enrollment code' }));
}

test('the issued code is a link to the enroll page with the code filled in', async () => {
  await issueCode();
  const link = await screen.findByRole('link', { name: 'ABC123XYZ' });
  expect(link).toHaveAttribute('href', `${window.location.origin}/admin/enroll?code=ABC123XYZ`);
});

test('the page says where to type the code on another device', async () => {
  await issueCode();
  const link = await screen.findByRole('link', { name: `${window.location.origin}/admin/enroll` });
  expect(link).toHaveAttribute('href', `${window.location.origin}/admin/enroll`);
});

test('trust this device enrolls the device you are using with the issued code', async () => {
  await issueCode();
  fetchMock.mockResolvedValueOnce(
    res([{ id: 'me', nickname: 'my phone', status: 'active', enrolledAt: '2026-01-01', lastSeenAt: null }]),
  ); // reload

  await userEvent.type(await screen.findByLabelText('Name for this device'), 'my phone');
  await userEvent.click(screen.getByRole('button', { name: 'Trust this device' }));

  await waitFor(() => expect(enrollThisDevice).toHaveBeenCalledWith('ABC123XYZ', 'my phone'));
  expect(await screen.findByText('This device is now trusted.')).toBeInTheDocument();
  expect(await screen.findByText('my phone')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: 'ABC123XYZ' })).not.toBeInTheDocument();
});

test('in the easy mode, the code opens the trust page at the bare Duck DNS name', async () => {
  fetchMock.mockResolvedValueOnce(res([])); // load
  fetchMock.mockResolvedValueOnce(res({ code: 'ABC123XYZ', expiresAt: new Date().toISOString() }, true, 201)); // issue
  render(<TrustedDevices publicAppOrigin="https://alice.duckdns.org" />);
  await screen.findByText('No devices enrolled yet.');

  await userEvent.click(screen.getByRole('button', { name: 'Issue enrollment code' }));

  expect(await screen.findByRole('link', { name: 'https://alice.duckdns.org/.idk-door/trust' })).toBeInTheDocument();
});

test('when the router opens another outside port, the code opens the trust page at that port', async () => {
  fetchMock.mockResolvedValueOnce(res([])); // load
  fetchMock.mockResolvedValueOnce(res({ code: 'ABC123XYZ', expiresAt: new Date().toISOString() }, true, 201)); // issue
  render(<TrustedDevices publicAppOrigin="https://alice.duckdns.org:8446" />);
  await screen.findByText('No devices enrolled yet.');

  await userEvent.click(screen.getByRole('button', { name: 'Issue enrollment code' }));

  expect(
    await screen.findByRole('link', { name: 'https://alice.duckdns.org:8446/.idk-door/trust' }),
  ).toBeInTheDocument();
});

test('in the easy mode, links to the road screen at the bare Duck DNS name, with the outside port', async () => {
  fetchMock.mockResolvedValueOnce(res([])); // load
  render(<TrustedDevices publicAppOrigin="https://alice.duckdns.org:8446" />);

  expect(await screen.findByRole('link', { name: 'https://alice.duckdns.org:8446/' })).toHaveAttribute(
    'href',
    'https://alice.duckdns.org:8446/',
  );
});

test('in the private mode, there is no link to the road screen at a Duck DNS name', async () => {
  fetchMock.mockResolvedValueOnce(res([])); // load
  render(<TrustedDevices />);
  await screen.findByText('No devices enrolled yet.');

  expect(screen.queryByText(/Your road screen and your apps/)).not.toBeInTheDocument();
});
