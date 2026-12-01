// @vitest-environment happy-dom
import { test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// deviceFetch has its own unit tests (device-rpc.test.ts). It is mocked here, so the
// component test checks what DeviceView does (which action calls what) without real
// WebCrypto in the DOM environment.
vi.mock('../lib/device-rpc.ts', () => ({
  deviceFetch: vi.fn(async () => okResponse()),
}));

const SERVICES = { services: [{ name: 'guestbook', path: '/guestbook/' }] };

function okResponse(): Response {
  return { ok: true, status: 200, json: async () => SERVICES } as unknown as Response;
}

import { DeviceView } from './DeviceView.tsx';
import { deviceFetch } from '../lib/device-rpc.ts';
import { idbDelete } from '../lib/idb.ts';

const GATEWAY = 'https://node.example:8443';
const dummyKey = {} as CryptoKeyPair;

beforeEach(async () => {
  vi.mocked(deviceFetch).mockReset();
  vi.mocked(deviceFetch).mockResolvedValue(okResponse());
  await idbDelete('config', 'gateway-url');
});

test('on start, signs in with the device key and shows connected', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  await waitFor(() =>
    expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/login', null),
  );
  expect(await screen.findByText(/Trusted device — connected/)).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: 'my-node' })).toBeInTheDocument();
});

test('shows the node name from the sign-in reply, because the install address may be out of reach', async () => {
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, node: { nickname: 'home-node' } }),
  } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="Your node" defaultGatewayUrl={GATEWAY} />);
  expect(await screen.findByRole('heading', { name: 'home-node' })).toBeInTheDocument();
});

test('shows an offline hint when the node is unreachable', async () => {
  vi.mocked(deviceFetch).mockRejectedValueOnce(new Error('network'));
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  expect(await screen.findByText(/Can.t reach your node/)).toBeInTheDocument();
});

test('lists the services from the node, each linked at the gateway where the device cookie signs you in', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  const link = await screen.findByRole('link', { name: 'Open guestbook' });
  expect(link).toHaveAttribute('href', `${GATEWAY}/guestbook/`);
  expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'GET', '/device-rpc/services', null);
});

test('says when there are no services to open', async () => {
  vi.mocked(deviceFetch).mockResolvedValue({ ok: true, status: 200, json: async () => ({ services: [] }) } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  expect(await screen.findByText('No services to open.')).toBeInTheDocument();
});

test('invite a friend posts the contact card as a signed device request', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('status'); // let the sign-in on start settle

  const card = '{"version":3,"nickname":"bob","public_key":"ed25519:x","hash_domain":"abcd1234","endpoints":["https://bob:8443"]}';
  // fireEvent (not userEvent.type) — JSON braces confuse userEvent's key syntax.
  fireEvent.change(screen.getByLabelText('Their contact card'), { target: { value: card } });
  await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));

  await waitFor(() =>
    expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/peer-invite', {
      contactCard: JSON.parse(card),
    }),
  );
  expect(await screen.findByText('Invite sent.')).toBeInTheDocument();
});

test('rejects an invite with invalid JSON before hitting the network', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('link', { name: 'Open guestbook' }); // the sign-in and services calls on start are done
  vi.mocked(deviceFetch).mockClear();

  fireEvent.change(screen.getByLabelText('Their contact card'), { target: { value: 'not json' } });
  await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));

  expect(await screen.findByText(/invalid JSON/)).toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalled();
});

test('update address sends the new node URL as a signed device request', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('status');

  await userEvent.type(screen.getByLabelText('New public address'), 'https://moved.example:8443');
  await userEvent.click(screen.getByRole('button', { name: 'Update' }));

  await waitFor(() =>
    expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'PUT', '/device-rpc/public-ip', {
      nodeUrl: 'https://moved.example:8443',
    }),
  );
});
