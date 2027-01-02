// @vitest-environment happy-dom
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// deviceFetch has its own unit tests (device-rpc.test.ts). It is mocked here, so the
// component test checks what DeviceView does (which action calls what) without real
// WebCrypto in the DOM environment.
vi.mock('../lib/device-rpc.ts', () => ({
  deviceFetch: vi.fn(async () => okResponse()),
}));

const SERVICES = { services: [{ name: 'guestbook', path: '/guestbook/', address: null }] };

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
import { idbDelete, idbGet, idbSet } from '../lib/idb.ts';

const GATEWAY = 'https://node.example:8443';
const dummyKey = {} as CryptoKeyPair;

beforeEach(async () => {
  vi.mocked(deviceFetch).mockReset();
  vi.mocked(navigateTo).mockClear();
  vi.mocked(deviceFetch).mockResolvedValue(okResponse());
  await idbDelete('config', 'gateway-url');
  await idbDelete('config', 'myCode');
  await idbDelete('config', 'heldCodes');
});

test('on start, signs in with the device key and shows connected', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  await waitFor(() => expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/login', null));
  expect(await screen.findByText(/Trusted device — connected/)).toBeInTheDocument();
  expect(screen.getByText('my-node')).toBeInTheDocument();
});

test('shows the node name from the sign-in reply, because the install address may be out of reach', async () => {
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, node: { nickname: 'home-node' } }),
  } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="Your node" defaultGatewayUrl={GATEWAY} />);
  expect(await screen.findByText('home-node')).toBeInTheDocument();
});

test('shows an offline hint when the node is unreachable', async () => {
  vi.mocked(deviceFetch).mockRejectedValueOnce(new Error('network'));
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  expect(await screen.findByText(/Can not reach your node/)).toBeInTheDocument();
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

test('an app with its own name opens at its address through the tunnel, with no one-visit link', async () => {
  vi.mocked(deviceFetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      services: [{ name: 'social-web', path: null, address: 'https://social-web.abcd1234.idknet/' }],
    }),
  } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  const link = await screen.findByRole('link', { name: 'Open social-web' });

  expect(link).toHaveAttribute('href', 'https://social-web.abcd1234.idknet/');
  expect(screen.getByText(/through the tunnel/)).toBeInTheDocument();

  fireEvent.click(link);

  expect(deviceFetch).not.toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/open-link', expect.anything());
  expect(navigateTo).not.toHaveBeenCalled();
});

test('a service with no path and no address shows its name only, never a link to nowhere', async () => {
  vi.mocked(deviceFetch).mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ services: [{ name: 'old-door', path: null, address: null }] }),
  } as unknown as Response);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByText('old-door')).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /old-door/ })).toBeNull();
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

const BOB_CODE = `IDK4:${'b'.repeat(64)};https://bob:8443;bob`;
const MY_CODE = `IDK4:${'m'.repeat(64)};${GATEWAY};home-node`;

test("paste a message with a friend's code: the screen sends the code text as a signed device request", async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('status'); // let the sign-in on start settle

  fireEvent.change(screen.getByLabelText('Or paste the message with their code'), {
    target: { value: `Add me on idk-net: ${BOB_CODE}` },
  });
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  await waitFor(() =>
    expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/peer-invite', { code: BOB_CODE }),
  );
  expect(await screen.findByText(/Now send bob your code/)).toBeInTheDocument();
});

test('a paste with no code says so before it reaches the network', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('link', { name: 'Open guestbook' }); // the sign-in and services calls on start are done
  vi.mocked(deviceFetch).mockClear();

  fireEvent.change(screen.getByLabelText('Or paste the message with their code'), { target: { value: 'hello' } });
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));

  expect(await screen.findByText(/That is not an idk-net code/)).toBeInTheDocument();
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
  expect(await screen.findByText(/Can not reach your node/)).toBeInTheDocument();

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

  expect(await screen.findByText(/Can not reach your node/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Enroll this phone again' })).not.toBeInTheDocument();
});

test('scan a friend: the screen shows who the code is for, sends it on your yes, then says to show yours', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockClear();

  scanText = BOB_CODE;
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));

  expect(screen.getByText(/at https:\/\/bob:8443/)).toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalled();

  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  await waitFor(() =>
    expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/peer-invite', { code: BOB_CODE }),
  );
  expect(await screen.findByText(/Now show bob your code/)).toBeInTheDocument();
});

test('a scan that the friend already answered says you are friends', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: true,
    status: 201,
    json: async () => ({ nickname: 'bob', status: 'trusted' }),
  } as unknown as Response);

  scanText = BOB_CODE;
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  expect(await screen.findByText('You and bob are friends.')).toBeInTheDocument();
});

test('scan a QR code that is not a code: says so and sends nothing', async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockClear();

  scanText = 'https://example.com/menu';
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));

  expect(await screen.findByText(/That is not an idk-net code/)).toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalled();
});

// The sign-in reply, with your own code text.
function signInWithMyCode() {
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ ok: true, node: { nickname: 'home-node', codeText: MY_CODE } }),
  } as unknown as Response);
}

test('shows your own code as a QR code, from the sign-in reply, with a Share button', async () => {
  signInWithMyCode();
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByRole('heading', { name: 'My code' })).toBeInTheDocument();
  expect(await screen.findByAltText('My code as a QR code')).toHaveAttribute('src', 'data:image/png;base64,QR');
  expect(screen.getByRole('button', { name: 'Share my code' })).toBeInTheDocument();
  expect(screen.getByText(MY_CODE)).toBeInTheDocument();
});

test('scan your own code: says so, and sends nothing', async () => {
  signInWithMyCode();
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('heading', { name: 'My code' });
  await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockClear();

  scanText = MY_CODE;
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));

  expect(await screen.findByText(/That is your own code/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Add friend' })).not.toBeInTheDocument();
  expect(deviceFetch).not.toHaveBeenCalled();
});

test("a refused add shows the node's reason", async () => {
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByRole('link', { name: 'Open guestbook' });
  vi.mocked(deviceFetch).mockResolvedValueOnce({
    ok: false,
    status: 409,
    json: async () => ({ error: 'You already added this friend' }),
  } as unknown as Response);

  scanText = BOB_CODE;
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  expect(await screen.findByText('You already added this friend')).toBeInTheDocument();
});

// Answer the road screen's calls, with these CAs for /device-rpc/ca.
function answerWithCas(cas: {
  current: string | null;
  next: string | null;
  overlapEndsAt: string | null;
  fileName?: string;
}) {
  vi.mocked(deviceFetch).mockImplementation(async (_url, _key, _method, path) => {
    const body = path === '/device-rpc/ca' ? cas : SERVICES;
    return { ok: true, status: 200, json: async () => body } as unknown as Response;
  });
}

test('during the overlap, the road screen offers the new CA as a file named after the node, with the end date', async () => {
  answerWithCas({
    current: 'NEW PEM',
    next: null,
    overlapEndsAt: '2027-01-12T00:00:00Z',
    fileName: 'idk-net-abcd1234-home-ca.crt',
  });
  const createObjectURL = vi.fn(() => 'blob:ca');
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL, revokeObjectURL: vi.fn() }));
  const saved: string[] = [];
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    saved.push(this.download);
  });
  render(<DeviceView keyPair={dummyKey} nodeNickname="Home" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByText(/Your node switched to a new CA/)).toHaveTextContent(
    new Date('2027-01-12T00:00:00Z').toLocaleDateString(),
  );
  await userEvent.click(screen.getByRole('button', { name: 'Download the new CA' }));

  const blob = (createObjectURL.mock.calls[0] as unknown[])[0] as Blob;
  expect(await blob.text()).toBe('NEW PEM');
  expect(saved).toEqual(['idk-net-abcd1234-home-ca.crt']);
  click.mockRestore();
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

// --- Offline: the phone keeps your code, and holds friends' codes for your node ---

const OFFLINE = () => Promise.reject(new Error('network'));

/** The held codes and their answers are on the Friends page. */
async function openFriendsPage() {
  await userEvent.click(await screen.findByRole('button', { name: /^Friends/ }));
}

function friendsReply(status: string) {
  return { ok: true, status: 201, json: async () => ({ nickname: 'bob', status }) } as unknown as Response;
}

test('with no connection, the screen shows your saved code, marked as an offline copy', async () => {
  await idbSet('config', 'myCode', { codeText: MY_CODE, savedAt: '2026-12-14T12:00:00Z' });
  vi.mocked(deviceFetch).mockImplementation(OFFLINE);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByText(MY_CODE)).toBeInTheDocument();
  expect(screen.getByRole('note')).toHaveTextContent(/^Offline copy, saved /);
  expect(screen.getByRole('button', { name: 'Share my code' })).toBeInTheDocument();
});

test('a sign-in replaces the offline copy with the current code, and saves it', async () => {
  await idbSet('config', 'myCode', { codeText: 'IDK4:old', savedAt: '2026-12-14T12:00:00Z' });
  signInWithMyCode();
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByText(MY_CODE)).toBeInTheDocument();
  expect(screen.queryByRole('note')).not.toBeInTheDocument();
  await waitFor(async () =>
    expect(await idbGet<{ codeText: string }>('config', 'myCode')).toMatchObject({ codeText: MY_CODE }),
  );
});

test('an add with no connection holds the code, and says the phone sends it later', async () => {
  vi.mocked(deviceFetch).mockImplementation(OFFLINE);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByText(/Can not reach your node/);

  scanText = BOB_CODE;
  await userEvent.click(screen.getByRole('button', { name: 'Scan their code' }));
  await userEvent.click(screen.getByRole('button', { name: 'Fake scan' }));
  await userEvent.click(screen.getByRole('button', { name: 'Add friend' }));

  expect(
    await screen.findByText(/Saved\. Your phone sends bob's code to your node when it can reach it\./),
  ).toBeInTheDocument();
  await openFriendsPage();
  expect(screen.getByRole('list', { name: 'Waiting to send' })).toHaveTextContent(/bob, saved /);
  expect(await idbGet('config', 'heldCodes')).toEqual([expect.objectContaining({ codeText: BOB_CODE })]);
});

test('the next sign-in sends each held code, shows the answer, and stops holding it', async () => {
  await idbSet('config', 'heldCodes', [{ codeText: BOB_CODE, nickname: 'bob', heldAt: '2026-12-14T12:00:00Z' }]);
  vi.mocked(deviceFetch).mockImplementation(async (_url, _key, _method, path) =>
    path === '/device-rpc/peer-invite' ? friendsReply('trusted') : okResponse(),
  );
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  await openFriendsPage();
  expect(await screen.findByText('You and bob are friends.')).toBeInTheDocument();
  expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/peer-invite', { code: BOB_CODE });
  // The screen shows the answer first, then reads the held codes again from the phone's storage.
  await waitFor(() => expect(screen.queryByRole('list', { name: 'Waiting to send' })).not.toBeInTheDocument());
  expect(await idbGet('config', 'heldCodes')).toEqual([]);
});

test('a held code that your node refuses is shown with the reason, and not held again', async () => {
  await idbSet('config', 'heldCodes', [{ codeText: BOB_CODE, nickname: 'bob', heldAt: '2026-12-14T12:00:00Z' }]);
  vi.mocked(deviceFetch).mockImplementation(async (_url, _key, _method, path) =>
    path === '/device-rpc/peer-invite'
      ? ({
          ok: false,
          status: 409,
          json: async () => ({ error: 'You already added this friend' }),
        } as unknown as Response)
      : okResponse(),
  );
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  await openFriendsPage();
  expect(await screen.findByText('bob: You already added this friend')).toBeInTheDocument();
  expect(await idbGet('config', 'heldCodes')).toEqual([]);
});

test('Remove stops holding a code', async () => {
  await idbSet('config', 'heldCodes', [{ codeText: BOB_CODE, nickname: 'bob', heldAt: '2026-12-14T12:00:00Z' }]);
  vi.mocked(deviceFetch).mockImplementation(OFFLINE);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  await openFriendsPage();
  await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));

  await waitFor(() => expect(screen.queryByRole('heading', { name: 'Saved codes' })).not.toBeInTheDocument());
  expect(await idbGet('config', 'heldCodes')).toEqual([]);
});

test('when the phone comes back online, the screen signs in again', async () => {
  vi.mocked(deviceFetch).mockImplementation(OFFLINE);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByText(/Can not reach your node/);

  vi.mocked(deviceFetch).mockImplementation(async () => okResponse());
  fireEvent(window, new Event('online'));

  expect(await screen.findByText(/Trusted device — connected/)).toBeInTheDocument();
});

test('a sign-in that a newer one cancels still shows the answers for the codes it sent', async () => {
  await idbSet('config', 'heldCodes', [{ codeText: BOB_CODE, nickname: 'bob', heldAt: '2026-12-14T12:00:00Z' }]);

  // Your node answers the code slowly, so the second sign-in starts while the first sends.
  let answerInvite: (response: Response) => void = () => {};
  vi.mocked(deviceFetch).mockImplementation(async (_url, _key, _method, path) =>
    path === '/device-rpc/peer-invite' ? new Promise<Response>((resolve) => (answerInvite = resolve)) : okResponse(),
  );
  const { rerender } = render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await waitFor(() =>
    expect(deviceFetch).toHaveBeenCalledWith(GATEWAY, dummyKey, 'POST', '/device-rpc/peer-invite', { code: BOB_CODE }),
  );

  // The app learns the node's public address after the screen starts, so it signs in again.
  rerender(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl="https://node.example:9443" />);
  answerInvite(friendsReply('trusted'));

  await openFriendsPage();
  expect(await screen.findByText('You and bob are friends.')).toBeInTheDocument();
  await waitFor(() => expect(screen.getByText(/Trusted device — connected/)).toBeInTheDocument());
  expect(vi.mocked(deviceFetch).mock.calls.filter(([, , , path]) => path === '/device-rpc/peer-invite')).toHaveLength(
    1,
  );
});

test('the Friends button shows the Friends page, and Home goes back', async () => {
  vi.mocked(deviceFetch).mockImplementation(async (_url, _key, _method, path) =>
    path === '/device-rpc/peers'
      ? ({
          ok: true,
          status: 200,
          json: async () => ({ peers: [{ id: 'p1', nickname: 'bob', status: 'trusted', nextAttemptAt: null }] }),
        } as unknown as Response)
      : okResponse(),
  );
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByText(/Trusted device — connected/);

  await userEvent.click(screen.getByRole('button', { name: 'Friends' }));

  expect(await screen.findByRole('list', { name: 'Your friends' })).toHaveTextContent('bob');
  expect(screen.queryByRole('button', { name: 'Scan their code' })).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Home' }));

  expect(screen.getByRole('button', { name: 'Scan their code' })).toBeInTheDocument();
});

test('the Friends button counts the codes the phone holds', async () => {
  await idbSet('config', 'heldCodes', [{ codeText: BOB_CODE, nickname: 'bob', heldAt: '2026-12-14T12:00:00Z' }]);
  vi.mocked(deviceFetch).mockImplementation(OFFLINE);
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);

  expect(await screen.findByRole('button', { name: 'Friends (1)' })).toBeInTheDocument();
});

test('when the node is out of reach, Home address in the status line opens Home with the focus on the field', async () => {
  vi.mocked(deviceFetch).mockRejectedValue(new Error('network'));
  render(<DeviceView keyPair={dummyKey} nodeNickname="my-node" defaultGatewayUrl={GATEWAY} />);
  await screen.findByText(/Can not reach your node/);

  await userEvent.click(screen.getByRole('button', { name: /^Friends/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Home address' }));

  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Home address' })).toHaveFocus());
});

describe('on the public apps door', () => {
  const DOOR = 'https://alice.duckdns.org';
  const APPS = {
    apps: [{ name: 'social', url: 'https://social.alice.duckdns.org/' }],
    adminPage: null,
  };

  /** The door: it answers the sign-in and the list of apps. */
  function appsDoor() {
    vi.mocked(deviceFetch).mockImplementation(async (_url, _key, _method, path) => {
      if (path === '/device-rpc/login') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, node: { nickname: 'home-node', publicAddress: MOVED } }),
        } as unknown as Response;
      }

      return { ok: true, status: 200, json: async () => APPS } as unknown as Response;
    });
  }

  test('talks only to its own address, also when another address is saved, and never follows the public address', async () => {
    await idbSet('config', 'gateway-url', GATEWAY);
    appsDoor();
    render(<DeviceView keyPair={dummyKey} nodeNickname="Your node" defaultGatewayUrl={DOOR} roadOnly />);

    expect(await screen.findByText(/Trusted device — connected/)).toBeInTheDocument();
    await screen.findByRole('link', { name: 'Open social' });

    for (const [url] of vi.mocked(deviceFetch).mock.calls) expect(url).toBe(DOOR);
    expect(await idbGet('config', 'gateway-url')).toBe(GATEWAY);
  });

  test('lists your apps at their public names, and no services or CA', async () => {
    appsDoor();
    render(<DeviceView keyPair={dummyKey} nodeNickname="Your node" defaultGatewayUrl={DOOR} roadOnly />);

    expect(await screen.findByRole('link', { name: 'Open social' })).toHaveAttribute(
      'href',
      'https://social.alice.duckdns.org/',
    );
    expect(deviceFetch).toHaveBeenCalledWith(DOOR, dummyKey, 'GET', '/device-rpc/apps', null);
    expect(deviceFetch).not.toHaveBeenCalledWith(DOOR, dummyKey, 'GET', '/device-rpc/services', null);
    expect(deviceFetch).not.toHaveBeenCalledWith(DOOR, dummyKey, 'GET', '/device-rpc/ca', null);
  });

  test('has no home address field, and says how to install the app', async () => {
    appsDoor();
    render(<DeviceView keyPair={dummyKey} nodeNickname="Your node" defaultGatewayUrl={DOOR} roadOnly />);

    await screen.findByRole('link', { name: 'Open social' });
    expect(screen.queryByLabelText('Home address')).not.toBeInTheDocument();
    expect(screen.getByText(/Install this app from your browser's menu/)).toBeInTheDocument();
  });

  test('when the node no longer trusts the device, offers to trust this device again', async () => {
    vi.mocked(deviceFetch).mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: 'device not enrolled' }),
    } as unknown as Response);
    render(<DeviceView keyPair={dummyKey} nodeNickname="Your node" defaultGatewayUrl={DOOR} roadOnly />);

    expect(await screen.findByRole('button', { name: 'Trust this device again' })).toBeInTheDocument();
    expect(screen.queryByText(/enroll/i)).not.toBeInTheDocument();
  });

  test('when the node does not answer, says so with no home address button', async () => {
    vi.mocked(deviceFetch).mockRejectedValue(new Error('network'));
    render(<DeviceView keyPair={dummyKey} nodeNickname="Your node" defaultGatewayUrl={DOOR} roadOnly />);

    expect(await screen.findByText(/Can not reach your node. Check this phone's connection./)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Home address' })).not.toBeInTheDocument();
  });
});
