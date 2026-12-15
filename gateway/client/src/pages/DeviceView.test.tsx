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

vi.mock('../lib/device-key.ts', () => ({ clearDeviceKey: vi.fn(async () => {}) }));

// The camera does not exist in the test DOM. The fake scanner hands back whatever
// text the test puts in scanText, as if the camera had read it from a QR code.
let scanText = '';
vi.mock('./QrScanner.tsx', () => ({
  QrScanner: ({ onResult }: { onResult: (text: string) => void }) => (
    <button type="button" onClick={() => onResult(scanText)}>
      Fake scan
    </button>
  ),
}));

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,QR') } }));

vi.mock('../lib/navigate.ts', () => ({ navigateTo: vi.fn() }));

import { DeviceView } from './DeviceView.tsx';
import { navigateTo } from '../lib/navigate.ts';
import { clearDeviceKey } from '../lib/device-key.ts';
import { deviceFetch } from '../lib/device-rpc.ts';
import { idbDelete, idbGet } from '../lib/idb.ts';

const GATEWAY = 'https://node.example:8443';
const dummyKey = {} as CryptoKeyPair;

beforeEach(async () => {
  vi.mocked(deviceFetch).mockReset();
  vi.mocked(navigateTo).mockClear();
  vi.mocked(deviceFetch).mockResolvedValue(okResponse());
  await idbDelete('config', 'gateway-url');
});

test('on start, signs in with the device key and shows connected', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  await waitFor(() => expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/login', null));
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

test('Open gets a one-visit link from the node and goes there, so iOS keeps the session cookie', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  const link = await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ url: '/device-rpc/open?link=abc' }),
  } as unknown as Response);

  fireEvent.click(link);

  await waitFor(() => expect(navigateTo).toHaveBeenCalledWith(`${GATEWAY}/device-rpc/open?link=abc`));
  expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/open-link', { path: '/guestbook/' });
});

test('when the node gives no link, Open goes to the plain address', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  const link = await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockRejectedValueOnce(new Error('network'));

  fireEvent.click(link);

  await waitFor(() => expect(navigateTo).toHaveBeenCalledWith(`${GATEWAY}/guestbook/`));
});

test('says when there are no services to open', async () => {
  vi.mocked(deviceFetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ services: [] }),
  } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  expect(await screen.findByText('No services to open.')).toBeInTheDocument();
});

test('invite a friend posts the contact card as a signed device request', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('status'); // let the sign-in on start settle

  const card =
    '{"version":3,"nickname":"bob","public_key":"ed25519:x","hash_domain":"abcd1234","endpoints":["https://bob:8443"]}';
  // fireEvent (not userEvent.type) — JSON braces confuse userEvent's key syntax.
  fireEvent.change(screen.getByLabelText('Or paste their contact card'), { target: { value: card } });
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

  fireEvent.change(screen.getByLabelText('Or paste their contact card'), { target: { value: 'not json' } });
  await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));

  expect(await screen.findByText(/invalid JSON/)).toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalled();
});

test("the road screen has no form to change the node's public address, because the node keeps its own address", async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('status');
  expect(screen.queryByRole('heading', { name: /Update your node/ })).not.toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalledWith(GATEWAY, dummyKey, 'PUT', expect.anything(), expect.anything());
});

const MOVED = 'https://moved.example:8443';

/** A node that answers sign-in at GATEWAY and says its public address is MOVED. */
function nodeAdvertisingMoved(movedAnswers: boolean) {
  vi.mocked(deviceFetch).mockImplementation(async (url, _key, method, path) => {
    if (path === '/device-rpc/login' && url === MOVED && !movedAnswers) throw new Error('network');

    if (path === '/device-rpc/login') {
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, node: { nickname: 'home-node', publicAddress: MOVED } }),
      } as unknown as Response;
    }

    return okResponse();
  });
}

test("switches the home address to the node's public address from the sign-in reply, once it answers there", async () => {
  nodeAdvertisingMoved(true);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  const link = await screen.findByRole('link', { name: 'Open guestbook' });
  await waitFor(() => expect(link).toHaveAttribute('href', `${MOVED}/guestbook/`));
  expect(await idbGet('config', 'gateway-url')).toBe(MOVED);
  expect(await screen.findByLabelText('Home address')).toHaveValue(MOVED);
});

test("keeps the home address that works when the node's public address does not answer", async () => {
  nodeAdvertisingMoved(false);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByText(/Trusted device — connected/)).toBeInTheDocument();
  expect(await screen.findByRole('link', { name: 'Open guestbook' })).toHaveAttribute('href', `${GATEWAY}/guestbook/`);
  expect(await idbGet('config', 'gateway-url')).toBeUndefined();
});

test('saving a new home address signs in again at that address', async () => {
  vi.mocked(deviceFetch).mockRejectedValueOnce(new Error('network'));
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  expect(await screen.findByText(/Can.t reach your node/)).toBeInTheDocument();

  const input = await screen.findByLabelText('Home address');
  await userEvent.clear(input);
  await userEvent.type(input, MOVED);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));

  await waitFor(() => expect(deviceFetch).toHaveBeenCalledWith(MOVED, dummyKey, 'POST', '/device-rpc/login', null));
  expect(await screen.findByText(/Trusted device — connected/)).toBeInTheDocument();
});

test('when the node refuses this phone, the screen says so and offers to enroll again', async () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign });
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: false,
    status: 401,
    json: async () => ({ error: 'device not enrolled' }),
  } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByText(/no longer trusts this phone/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Enroll this phone again' }));

  await waitFor(() => expect(assign).toHaveBeenCalledWith('/admin/enroll'));
  expect(clearDeviceKey).toHaveBeenCalled();
  vi.unstubAllGlobals();
});

test('a refusal for a wrong phone clock shows the offline hint, and keeps the key', async () => {
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: false,
    status: 401,
    json: async () => ({ error: 'stale or invalid timestamp' }),
  } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByText(/Can.t reach your node/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Enroll this phone again' })).not.toBeInTheDocument();
});

const BOB = {
  version: 3,
  nickname: 'bob',
  public_key: 'ed25519:x',
  hash_domain: 'abcd1234',
  endpoints: ['https://bob:8443'],
};

test('scan a friend: the screen shows who the code is for, and sends the invite on your yes', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockClear();

  scanText = JSON.stringify(BOB);
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));

  expect(screen.getByText(/at https:\/\/bob:8443/)).toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));

  await waitFor(() =>
    expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/peer-invite', {
      contactCard: BOB,
    }),
  );
  expect(await screen.findByText('Invite sent.')).toBeInTheDocument();
});

test('scan a QR code that is not a contact card: says so and sends nothing', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockClear();

  scanText = 'https://example.com/menu';
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));

  expect(await screen.findByText('That QR code is not a contact card.')).toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalled();
});

test('shows your own contact card as a QR code, from the sign-in reply', async () => {
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({
      ok: true,
      node: { nickname: 'home-node', contactCard: { nickname: 'home-node', endpoints: [GATEWAY] } },
    }),
  } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByRole('heading', { name: 'My contact card' })).toBeInTheDocument();
  expect(await screen.findByAltText('My contact card QR code')).toHaveAttribute('src', 'data:image/png;base64,QR');
  expect(screen.getByRole('button', { name: 'Copy my card' })).toBeInTheDocument();
});

test('scan your own code: says so, and sends nothing', async () => {
  const mine = {
    version: 3,
    nickname: 'home-node',
    public_key: 'ed25519:mine',
    hash_domain: 'aaaa1111',
    endpoints: [GATEWAY],
  };
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, node: { nickname: 'home-node', contactCard: mine } }),
  } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('heading', { name: 'My contact card' });
  await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockClear();

  scanText = JSON.stringify(mine);
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));

  expect(await screen.findByText(/That’s your own code/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Send invite' })).toBeInTheDocument(); // the paste form's button, not a confirm
  expect(screen.queryByText(/^Invite /)).not.toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalled();
});

test("a refused invite shows the node's reason", async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: false,
    status: 409,
    json: async () => ({ error: 'Peer with this public key already exists' }),
  } as unknown as Response);

  scanText = JSON.stringify(BOB);
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));
  await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));

  expect(
    await screen.findByText('Couldn’t send the invite: Peer with this public key already exists.'),
  ).toBeInTheDocument();
});

// Answer the road screen's calls, with these CAs for /device-rpc/ca.
function answerWithCas(cas: { current: string | null; next: string | null; overlapEndsAt: string | null }) {
  vi.mocked(deviceFetch).mockImplementation(async (_url, _key, _method, path) => {
    const body = path === '/device-rpc/ca' ? cas : SERVICES;
    return { ok: true, status: 200, json: async () => body } as unknown as Response;
  });
}

test('during the overlap, the road screen offers the new CA as a file, with the end date', async () => {
  answerWithCas({ current: 'NEW PEM', next: null, overlapEndsAt: '2027-01-12T00:00:00Z' });
  const createObjectURL = vi.fn(() => 'blob:ca');
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
  render(<DeviceView keyPair={dummyKey} nodeNickname="Home" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByText(/Your node switched to a new CA/)).toHaveTextContent(
    new Date('2027-01-12T00:00:00Z').toLocaleDateString(),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Download the new CA' }));

  const blob = (createObjectURL.mock.calls[0] as unknown[])[0] as Blob;
  expect(await blob.text()).toBe('NEW PEM');
});

test('before the switch, the road screen offers the prepared CA', async () => {
  answerWithCas({ current: 'OLD PEM', next: 'NEXT PEM', overlapEndsAt: null });
  render(<DeviceView keyPair={dummyKey} nodeNickname="Home" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByText(/Your node has a new CA ready/)).toBeInTheDocument();
});

test('with no new CA and no overlap, the road screen offers nothing', async () => {
  answerWithCas({ current: 'PEM', next: null, overlapEndsAt: null });
  render(<DeviceView keyPair={dummyKey} nodeNickname="Home" defaultGatewayUrl={GATEWAY} />);

  await waitFor(() => expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'GET', '/device-rpc/ca', null));
  expect(screen.queryByRole('button', { name: 'Download the new CA' })).toBeNull();
});
