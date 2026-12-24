// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }));

import QRCode from 'qrcode';
import { OwnerTunnel, type TunnelStatus } from './OwnerTunnel.tsx';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
  vi.mocked(QRCode.toDataURL).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function res(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

const RUNNING: TunnelStatus = {
  configured: true,
  running: true,
  applying: true,
  writeFailed: false,
  port: 51820,
  endpoint: { host: '203.0.113.7', source: 'public-endpoint', warning: null },
  nodeAddress: '10.77.0.1',
  hashDomain: 'ab12cd34',
  nodeKeyFingerprint: 'zoLUXrKx',
  devices: [],
};

const PIXEL = { id: 'd1', name: 'Pixel', address: '10.77.0.2', createdAt: '2026-12-20' };

const CONFIG = '[Interface]\nPrivateKey = secret\nAddress = 10.77.0.2/32\n';

test('the part says the tunnel is on, and where devices connect', async () => {
  fetchMock.mockResolvedValueOnce(res(RUNNING));
  render(<OwnerTunnel />);

  expect(await screen.findByText(/The tunnel is on/)).toBeInTheDocument();
  expect(screen.getByText('203.0.113.7:51820')).toBeInTheDocument();
  expect(screen.getByText('zoLUXrKx')).toBeInTheDocument();
  expect(screen.getByText(/Forward UDP port 51820/)).toBeInTheDocument();
});

test('a node without the tunnel says so, points to the log, and offers no form', async () => {
  fetchMock.mockResolvedValueOnce(
    res({
      ...RUNNING,
      configured: false,
      running: false,
      applying: false,
      port: null,
      endpoint: null,
      nodeAddress: null,
      hashDomain: null,
      nodeKeyFingerprint: null,
    }),
  );
  render(<OwnerTunnel />);

  expect(await screen.findByText(/The tunnel is off/)).toBeInTheDocument();
  expect(screen.getByText('[tunnel]')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add device' })).not.toBeInTheDocument();
});

test('without a public address, the part links to it, and Add is off', async () => {
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, endpoint: null }));
  render(<OwnerTunnel />);

  expect(await screen.findByText(/needs your node's public address/)).toBeInTheDocument();
  await userEvent.type(screen.getByLabelText('Device name'), 'Pixel');
  expect(screen.getByRole('button', { name: 'Add device' })).toBeDisabled();
});

test('a tunnel that is not running says how to start it', async () => {
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, running: false }));
  render(<OwnerTunnel />);

  expect(await screen.findByText(/The tunnel is not running/)).toBeInTheDocument();
});

test('adding a device shows its QR code, the .conf download, and the steps, until Done', async () => {
  fetchMock.mockResolvedValueOnce(res(RUNNING)); // load
  fetchMock.mockResolvedValueOnce(
    res({ device: { id: 'd1', name: 'Pixel', address: '10.77.0.2' }, config: CONFIG }, true, 201),
  ); // add
  fetchMock.mockResolvedValueOnce(
    res({
      ...RUNNING,
      devices: [{ id: 'd1', name: 'Pixel', address: '10.77.0.2', createdAt: '2026-12-22' }],
    }),
  ); // reload
  render(<OwnerTunnel />);

  await userEvent.type(await screen.findByLabelText('Device name'), ' Pixel ');
  await userEvent.click(screen.getByRole('button', { name: 'Add device' }));

  expect(fetchMock).toHaveBeenCalledWith('/owner-tunnel/devices', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Pixel' }),
  });
  expect(await screen.findByRole('img', { name: 'WireGuard QR code for Pixel' })).toBeInTheDocument();
  expect(QRCode.toDataURL).toHaveBeenCalledWith(CONFIG, expect.objectContaining({ width: 560 }));

  const download = screen.getByRole('link', { name: 'Download idk-pixel.conf' });
  expect(download).toHaveAttribute('download', 'idk-pixel.conf');
  expect(decodeURIComponent(download.getAttribute('href')!.split(',')[1])).toBe(CONFIG);

  expect(screen.getByText(/the button on the left/)).toBeInTheDocument();
  expect(screen.getByText(/has no QR scanner/)).toBeInTheDocument();
  expect(screen.getByText(/set Private DNS to Off/)).toBeInTheDocument();
  expect(screen.getByText(/Delete the downloaded file/)).toBeInTheDocument();
  expect(screen.getByText('https://ab12cd34.idknet/admin/')).toBeInTheDocument();
  // The steps take the focus, and Done gives it back to the name.
  expect(screen.getByRole('heading', { name: 'Set up Pixel' })).toHaveFocus();

  await userEvent.click(screen.getByRole('button', { name: 'Done' }));
  expect(screen.queryByRole('img', { name: /WireGuard QR code/ })).not.toBeInTheDocument();
  expect(screen.getByLabelText('Device name')).toHaveFocus();
});

test("the node's error shows when a device can not be added", async () => {
  fetchMock.mockResolvedValueOnce(res(RUNNING));
  fetchMock.mockResolvedValueOnce(res({ error: 'The tunnel has no free address.' }, false, 409));
  render(<OwnerTunnel />);

  await userEvent.type(await screen.findByLabelText('Device name'), 'Pixel');
  await userEvent.click(screen.getByRole('button', { name: 'Add device' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('The tunnel has no free address.');
});

test('the list shows each device with Revoke, after you confirm, and a revoked device leaves it', async () => {
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, devices: [PIXEL] })); // load
  fetchMock.mockResolvedValueOnce(res({ ok: true })); // revoke
  fetchMock.mockResolvedValueOnce(res(RUNNING)); // reload
  const confirm = vi.fn().mockReturnValueOnce(false).mockReturnValueOnce(true);
  vi.stubGlobal('confirm', confirm);
  render(<OwnerTunnel />);

  expect(await screen.findByText('Pixel')).toBeInTheDocument();
  expect(screen.queryByText('(this device)')).not.toBeInTheDocument();

  // Cancel changes nothing.
  await userEvent.click(screen.getByRole('button', { name: 'Revoke Pixel' }));
  expect(confirm).toHaveBeenCalledWith(
    'Revoke Pixel? It can no longer reach your node through the tunnel. If you use it away from home now, you lose the admin page until you are home.',
  );
  expect(fetchMock).toHaveBeenCalledTimes(1);

  await userEvent.click(screen.getByRole('button', { name: 'Revoke Pixel' }));
  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/owner-tunnel/devices/d1/revoke', { method: 'POST' }));
  expect(await screen.findByText('No devices yet.')).toBeInTheDocument();
});

test('the device you use now says "this device", and its revoke warns that you are signed out here', async () => {
  const IPAD = { id: 'd2', name: 'iPad', address: '10.77.0.3', createdAt: '2026-12-21' };
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, devices: [PIXEL, IPAD], thisDeviceId: 'd1' }));
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  render(<OwnerTunnel />);

  // A screen reader hears which device is this one.
  const pixelButton = await screen.findByRole('button', { name: 'Revoke Pixel (this device)' });
  expect(screen.getByRole('button', { name: 'Revoke iPad' })).toBeInTheDocument();

  await userEvent.click(pixelButton);
  expect(confirm).toHaveBeenCalledWith(
    'Revoke Pixel, the device you are using now? Its tunnel stops, and this page stops working here at once. To use it again, add it again from another device or on your home network.',
  );
});

test('after you revoke the device you use now, the page does not reload, and says what happened', async () => {
  const IPAD = { id: 'd2', name: 'iPad', address: '10.77.0.3', createdAt: '2026-12-21' };
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, devices: [PIXEL, IPAD], thisDeviceId: 'd1' })); // load
  fetchMock.mockResolvedValueOnce(res({ ok: true })); // revoke
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  render(<OwnerTunnel />);

  await userEvent.click(await screen.findByRole('button', { name: 'Revoke Pixel (this device)' }));

  expect(await screen.findByRole('status')).toHaveTextContent(
    'Pixel is revoked. This page can not reach your node from here now.',
  );
  expect(screen.queryByText('Pixel')).not.toBeInTheDocument();
  expect(screen.getByText('iPad')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

test("a revoke that the node can not apply shows the node's words, and the tunnel shows as off", async () => {
  const notApplied = 'The revoke is not applied yet. The tunnel is off until the node can write its settings.';
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, devices: [PIXEL] }));
  fetchMock.mockResolvedValueOnce(res({ error: notApplied }, false, 503));
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, running: false, writeFailed: true, devices: [PIXEL] }));
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  render(<OwnerTunnel />);

  await userEvent.click(await screen.findByRole('button', { name: 'Revoke Pixel' }));

  expect(await screen.findByText(notApplied)).toBeInTheDocument();
  expect(await screen.findByText(/could not write its settings/)).toBeInTheDocument();
});

test('a tunnel that stopped applying changes shows a warning by the device list', async () => {
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, applying: false, devices: [PIXEL] }));
  render(<OwnerTunnel />);

  expect(await screen.findByText('The tunnel is not applying changes.')).toBeInTheDocument();
});

test('a device whose config names an old address says to add it again', async () => {
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, devices: [{ ...PIXEL, outdated: true }] }));
  render(<OwnerTunnel />);

  expect(await screen.findByText('This device has the old address. Revoke it and add it again.')).toBeInTheDocument();
});

test('a detected IP warns that the address can change, and a failing Duck DNS says so', async () => {
  fetchMock.mockResolvedValueOnce(
    res({ ...RUNNING, endpoint: { host: '203.0.113.7', source: 'detected-ip', warning: 'duckdns-failing' } }),
  );
  render(<OwnerTunnel />);

  expect(await screen.findByText("Your node's address can change.")).toBeInTheDocument();
  expect(screen.getByText(/Duck DNS did not update your address/)).toBeInTheDocument();
});

test('when the network fails, each action says what could not be done', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  const { unmount } = render(<OwnerTunnel />);

  expect(await screen.findByRole('alert')).toHaveTextContent('Could not read the tunnel settings.');
  unmount();

  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, devices: [PIXEL] }));
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')); // add
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, devices: [PIXEL] })); // reload
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')); // revoke
  fetchMock.mockResolvedValueOnce(res({ ...RUNNING, devices: [PIXEL] })); // reload
  vi.stubGlobal(
    'confirm',
    vi.fn(() => true),
  );
  render(<OwnerTunnel />);

  await userEvent.type(await screen.findByLabelText('Device name'), 'iPad');
  await userEvent.click(screen.getByRole('button', { name: 'Add device' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('Could not add the device.');
  // The button works again.
  expect(screen.getByRole('button', { name: 'Add device' })).toBeEnabled();

  await userEvent.click(screen.getByRole('button', { name: 'Revoke Pixel' }));
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Could not revoke the device.'));
});

test('when the QR code can not be drawn, the add says so', async () => {
  fetchMock.mockResolvedValueOnce(res(RUNNING));
  fetchMock.mockResolvedValueOnce(res({ device: PIXEL, config: CONFIG }, true, 201));
  fetchMock.mockResolvedValueOnce(res(RUNNING));
  vi.mocked(QRCode.toDataURL).mockRejectedValueOnce(new Error('too long') as never);
  render(<OwnerTunnel />);

  await userEvent.type(await screen.findByLabelText('Device name'), 'Pixel');
  await userEvent.click(screen.getByRole('button', { name: 'Add device' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Could not add the device.');
  expect(screen.queryByRole('img', { name: /WireGuard QR code/ })).not.toBeInTheDocument();
});

test('a session that ended says to sign in again', async () => {
  fetchMock.mockResolvedValueOnce(res({ error: 'Admin session required' }, false, 401));
  render(<OwnerTunnel />);

  expect(await screen.findByRole('alert')).toHaveTextContent('Your session ended. Sign in again, then try again.');
});
