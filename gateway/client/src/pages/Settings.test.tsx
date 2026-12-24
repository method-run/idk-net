// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Settings } from './Settings.tsx';
import { idbDelete, idbGet } from '../lib/idb.ts';

const fetchMock = vi.fn();

beforeEach(async () => {
  await idbDelete('config', 'gateway-url');
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function res(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

const identity = {
  nickname: 'my-node',
  publicKey: 'ed25519:abc',
  nodeUrl: 'https://node.example:8443',
  contactCard: { endpoints: ['https://node.example:8443'] },
};

/** Answer each page load by URL, so the Let's Encrypt answer can vary per test. */
function answerPageLoads(letsEncrypt: unknown, duckdns: unknown = null) {
  fetchMock.mockImplementation(async (input: RequestInfo | URL) => {
    const url = String(input);

    if (url === '/identity') return res(identity);
    if (url === '/identity/letsencrypt') return res(letsEncrypt);
    if (url === '/identity/duckdns') return res(duckdns);
    if (url === '/identity/devices') return res([]);
    if (url === '/identity/webhook')
      return res({ url: null, lastFiredAt: null, lastError: null, lastAddress: null, lastKind: null });

    return res(null);
  });
}

const PRIVATE = {
  trustMode: 'private',
  lanIp: '192.168.1.20',
  hasCert: false,
  names: [],
  notAfter: null,
  lastAttemptAt: null,
  lastError: null,
};

test('shows the private trust mode, and the easy way waits for Duck DNS', async () => {
  answerPageLoads(PRIVATE);
  render(<Settings />);

  expect(await screen.findByRole('radio', { name: /Private/ })).toBeChecked();
  expect(screen.getByRole('radio', { name: /Easy/ })).toBeDisabled();
});

test('in the easy way, Disconnect Duck DNS warns first, and disconnects only on confirm', async () => {
  answerPageLoads(
    { ...PRIVATE, trustMode: 'easy', hasCert: true, notAfter: '2027-03-01T00:00:00.000Z' },
    { hostname: 'mynode', lastCheckedAt: null, lastSuccessAt: null, lastError: null },
  );
  render(<Settings />);

  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Duck DNS' }));

  expect(screen.getByText(/Each device must install your personal CA/)).toBeInTheDocument();
  expect(fetchMock).not.toHaveBeenCalledWith('/identity/duckdns', { method: 'DELETE' });

  const warning = within(screen.getByRole('dialog'));
  await userEvent.click(warning.getByRole('button', { name: 'Disconnect Duck DNS' }));

  expect(fetchMock).toHaveBeenCalledWith('/identity/duckdns', { method: 'DELETE' });
});

test('in the private way, the Disconnect Duck DNS prompt names the devices whose road screen uses the name', async () => {
  answerPageLoads(
    { ...PRIVATE, devicesOnDuckdns: ['DoomPhone'] },
    { hostname: 'mynode', lastCheckedAt: null, lastSuccessAt: null, lastError: null },
  );
  const confirm = vi.fn(() => false);
  vi.stubGlobal('confirm', confirm);
  render(<Settings />);

  await userEvent.click(await screen.findByRole('button', { name: 'Disconnect Duck DNS' }));

  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('by your Duck DNS name: DoomPhone.'));
  expect(fetchMock).not.toHaveBeenCalledWith('/identity/duckdns', { method: 'DELETE' });
});

const DUCKDNS = { hostname: 'mynode', lastCheckedAt: null, lastSuccessAt: null, lastError: null, admin: null };

test('the Duck DNS fields come with the steps on duckdns.org, and the name shows that it follows the public IP', async () => {
  answerPageLoads(PRIVATE, { ...DUCKDNS, lastSuccessAt: '2026-12-14T00:00:00.000Z' });
  render(<Settings />);

  expect(await screen.findByText(/mynode\.duckdns\.org points at your public IP/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'duckdns.org' })).toHaveAttribute('href', 'https://www.duckdns.org/');
});

test('shows the admin name and the LAN address it points at, or its last error', async () => {
  const admin = { hostname: 'mynode-admin', ip: '192.168.1.20', lastSuccessAt: null, lastError: null };
  answerPageLoads(PRIVATE, { ...DUCKDNS, admin });
  const { unmount } = render(<Settings />);

  expect(await screen.findByLabelText('Admin name (optional)')).toHaveValue('mynode-admin');
  expect(screen.getByText(/mynode-admin\.duckdns\.org points at 192\.168\.1\.20\./)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: /^https:\/\/mynode-admin\.duckdns\.org/ })).toHaveAttribute(
    'target',
    '_blank',
  );
  unmount();

  answerPageLoads(PRIVATE, { ...DUCKDNS, admin: { ...admin, lastError: 'Duck DNS replied: KO' } });
  render(<Settings />);

  expect(await screen.findByRole('alert')).toHaveTextContent('mynode-admin.duckdns.org: Duck DNS replied: KO');
});

test('Save address sends the admin name with the Duck DNS name and token', async () => {
  answerPageLoads(PRIVATE, DUCKDNS);
  render(<Settings />);

  await userEvent.type(await screen.findByLabelText('Admin name (optional)'), 'mynode-admin');
  await userEvent.type(screen.getByLabelText('Duck DNS token'), 'abcdef01-2345');
  await userEvent.click(screen.getByRole('button', { name: 'Save address' }));

  const put = fetchMock.mock.calls.find(([url, init]) => url === '/identity/duckdns' && init?.method === 'PUT');
  expect(JSON.parse(put![1].body)).toEqual({
    hostname: 'mynode',
    adminHostname: 'mynode-admin',
    token: 'abcdef01-2345',
  });
});

test('with Duck DNS set up, Save address can leave the token empty, and the node keeps the stored one', async () => {
  answerPageLoads(PRIVATE, DUCKDNS);
  render(<Settings />);

  await userEvent.type(await screen.findByLabelText('Admin name (optional)'), 'mynode-admin');
  await userEvent.click(screen.getByRole('button', { name: 'Save address' }));

  const put = fetchMock.mock.calls.find(([url, init]) => url === '/identity/duckdns' && init?.method === 'PUT');
  expect(JSON.parse(put![1].body)).toEqual({ hostname: 'mynode', adminHostname: 'mynode-admin' });
});

test('Save address shows why the node refused the change, next to the button', async () => {
  answerPageLoads(PRIVATE, DUCKDNS);
  const answer = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === '/identity/duckdns' && init?.method === 'PUT'
      ? res({ error: 'The admin name must differ from the Duck DNS hostname' }, false, 400)
      : answer(input, init),
  );
  render(<Settings />);

  await userEvent.type(await screen.findByLabelText('Admin name (optional)'), 'mynode');
  await userEvent.click(screen.getByRole('button', { name: 'Save address' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('The admin name must differ from the Duck DNS hostname');
});

test('when a save gives the node a certificate this browser no longer accepts, Settings says to reload', async () => {
  answerPageLoads(PRIVATE, DUCKDNS);
  const answer = fetchMock.getMockImplementation()!;
  // This browser clicked past the warning, so it refuses the new certificate.
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).startsWith(window.location.origin)) throw new TypeError('Failed to fetch');
    return answer(input, init);
  });
  render(<Settings />);

  await userEvent.click(await screen.findByRole('button', { name: 'Save address' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Your node has a new certificate. Reload this page');
  expect(screen.getByRole('button', { name: 'Reload' })).toBeInTheDocument();
});

test('when this browser still accepts the certificate after a save, Settings shows no reload message', async () => {
  answerPageLoads(PRIVATE, DUCKDNS);
  render(<Settings />);

  await userEvent.click(await screen.findByRole('button', { name: 'Save address' }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(`${window.location.origin}/identity`, expect.anything()));
  expect(screen.queryByText(/Your node has a new certificate/)).toBeNull();
});

test('has one address part, Public address, and no separate home address', async () => {
  answerPageLoads(PRIVATE);
  render(<Settings />);
  expect(await screen.findByRole('heading', { name: 'Public address' })).toBeInTheDocument();
  expect(screen.queryByRole('heading', { name: 'Home address' })).toBeNull();
});

test("saving the address also updates this device's home address", async () => {
  const MOVED = 'https://203.0.113.7:8443';
  let saved = false;

  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);

    if (url === '/identity/node-url' && init?.method === 'PUT') {
      saved = true;
      return res({ ok: true });
    }

    if (url === '/identity') {
      return res(saved ? { ...identity, nodeUrl: MOVED, contactCard: { endpoints: [MOVED] } } : identity);
    }

    if (url === '/identity/letsencrypt') return res(PRIVATE);
    if (url === '/identity/devices') return res([]);
    if (url === '/identity/webhook')
      return res({ url: null, lastFiredAt: null, lastError: null, lastAddress: null, lastKind: null });

    return res(null);
  });

  render(<Settings />);
  const ip = await screen.findByRole('textbox', { name: 'Public IP or name' });
  await userEvent.clear(ip);
  await userEvent.type(ip, '203.0.113.7');
  await userEvent.click(screen.getByRole('button', { name: 'Save address' }));

  await vi.waitFor(async () => {
    expect(await idbGet('config', 'gateway-url')).toBe(MOVED);
  });
});

const HOME_NETWORK_ERROR =
  'Friends can not use a home-network address. Use your public IP or a name that points to it.';

test('when your node refuses the address, Save address shows why', async () => {
  answerPageLoads(PRIVATE);
  const pageLoads = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === '/identity/node-url' && init?.method === 'PUT'
      ? res({ error: HOME_NETWORK_ERROR }, false, 400)
      : pageLoads(input, init),
  );
  render(<Settings />);
  const ip = await screen.findByRole('textbox', { name: 'Public IP or name' });
  await userEvent.clear(ip);
  await userEvent.type(ip, 'printer.local');
  await userEvent.click(screen.getByRole('button', { name: 'Save address' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(HOME_NETWORK_ERROR);
});

test('a home-network IP gets the reason before the save, and the page does not send it', async () => {
  answerPageLoads(PRIVATE);
  render(<Settings />);
  const ip = await screen.findByRole('textbox', { name: 'Public IP or name' });
  await userEvent.clear(ip);
  await userEvent.type(ip, '192.168.4.20');
  await userEvent.click(screen.getByRole('button', { name: 'Save address' }));

  expect(await screen.findByRole('alert')).toHaveTextContent(HOME_NETWORK_ERROR);
  expect(fetchMock).not.toHaveBeenCalledWith('/identity/node-url', expect.anything());
});

test('Detect asks your node for its public IP, and fills the field', async () => {
  answerPageLoads(PRIVATE);
  const pageLoads = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === '/identity/public-ip/detect' ? res({ ip: '203.0.113.7' }) : pageLoads(input, init),
  );
  render(<Settings />);

  await userEvent.click(await screen.findByRole('button', { name: 'Detect' }));

  expect(fetchMock).toHaveBeenCalledWith('/identity/public-ip/detect', { method: 'POST' });
  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Public IP or name' })).toHaveValue('203.0.113.7'));
});

test('when your node can not find its public IP, Detect says so', async () => {
  answerPageLoads(PRIVATE);
  const pageLoads = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === '/identity/public-ip/detect'
      ? res({ error: 'Your node could not find its public address' }, false, 502)
      : pageLoads(input, init),
  );
  render(<Settings />);

  await userEvent.click(await screen.findByRole('button', { name: 'Detect' }));

  expect(await screen.findByText('Your node could not find its public address')).toBeInTheDocument();
});

test('with a public IP, you type the port; with a Duck DNS name, the node sets it', async () => {
  answerPageLoads(PRIVATE);
  const { unmount } = render(<Settings />);

  expect(await screen.findByRole('spinbutton', { name: 'Port' })).toHaveValue(8443);
  unmount();

  answerPageLoads(PRIVATE, DUCKDNS);
  render(<Settings />);

  expect(await screen.findByText(/With a Duck DNS name, your node sets the port/)).toBeInTheDocument();
  expect(screen.queryByRole('spinbutton', { name: 'Port' })).toBeNull();
});

test('while the public address is a placeholder, the router steps are open', async () => {
  const placeholder = { ...identity, contactCard: { endpoints: ['https://localhost:8443'] } };
  answerPageLoads(PRIVATE);
  const pageLoads = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === '/identity' ? res(placeholder) : pageLoads(input, init),
  );
  render(<Settings />);

  expect(await screen.findByText(/This is a placeholder/)).toBeInTheDocument();
  expect(screen.getByText('Set up your router').closest('details')).toHaveAttribute('open');
});

test('a part shows its error next to its own button', async () => {
  answerPageLoads(PRIVATE);
  const pageLoads = fetchMock.getMockImplementation()!;
  fetchMock.mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === '/identity/nickname' ? res({}, false, 500) : pageLoads(input, init),
  );
  render(<Settings />);

  await userEvent.click(await screen.findByRole('button', { name: 'Save name' }));

  const nodeName = screen.getByRole('heading', { name: 'Node name' }).closest('section')!;
  expect(await within(nodeName).findByRole('alert')).toHaveTextContent('Could not save the name.');
});

test('the list at the top links to each part, and to the parts it needs', async () => {
  answerPageLoads(PRIVATE);
  render(<Settings />);

  const contents = within(await screen.findByRole('navigation', { name: 'On this page' }));
  expect(contents.getAllByRole('link', { name: 'Public address' }).map((a) => a.getAttribute('href'))).toEqual([
    '#public-address',
    '#public-address',
    '#public-address',
    '#public-address',
  ]);
  expect(contents.getAllByRole('link', { name: 'How your devices trust your node' })).toHaveLength(3);
  expect(contents.getByRole('link', { name: 'Tunnel for your devices' })).toHaveAttribute('href', '#owner-tunnel');
  expect(document.getElementById('device-trust')).toHaveTextContent('How your devices trust your node');
});
