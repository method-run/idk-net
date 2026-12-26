// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, params, children, ...rest }: { to: string; params?: { name: string }; children: ReactNode }) => (
    <a href={params ? to.replace('$name', params.name) : to} {...rest}>
      {children}
    </a>
  ),
}));

import { Services } from './Services.tsx';

const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function res(body: unknown, ok = true, status = 200) {
  return { ok, status, json: async () => body } as Response;
}

const guestbook = {
  id: 'svc-1',
  name: 'guestbook',
  tier: 'first-party',
  upstreamUrl: 'http://guestbook:3001',
  exposure: 'path',
  egress: 'none',
  enabled: true,
  createdAt: '2026-01-01',
};

test('lists the services with an Open link for an enabled path service', async () => {
  fetchMock.mockResolvedValueOnce(res([guestbook]));
  render(<Services />);
  expect(await screen.findByText('guestbook')).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Open guestbook' })).toHaveAttribute('href', '/guestbook/');
});

test('a service that is off shows no Open link', async () => {
  fetchMock.mockResolvedValueOnce(res([{ ...guestbook, enabled: false }]));
  render(<Services />);
  await screen.findByText('guestbook');
  expect(screen.queryByRole('link', { name: /^Open/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Turn on guestbook' })).toBeInTheDocument();
});

test('adding a service posts it and reloads the list', async () => {
  fetchMock.mockResolvedValueOnce(res([]));
  fetchMock.mockResolvedValueOnce(res({ ...guestbook, id: 'svc-2', name: 'photos' }, true, 201));
  fetchMock.mockResolvedValueOnce(res([{ ...guestbook, id: 'svc-2', name: 'photos' }]));
  render(<Services />);
  await screen.findByText('No services yet.');

  await userEvent.type(screen.getByLabelText('Name'), 'photos');
  await userEvent.type(screen.getByLabelText('Address inside your network'), 'http://photos:8080');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));

  expect(await screen.findByText('photos')).toBeInTheDocument();
  const [, init] = fetchMock.mock.calls[1];
  expect(JSON.parse(init.body)).toMatchObject({
    name: 'photos',
    tier: 'byo',
    upstreamUrl: 'http://photos:8080',
    exposure: 'path',
  });
});

test("a refused add shows the node's message", async () => {
  fetchMock.mockResolvedValueOnce(res([]));
  fetchMock.mockResolvedValueOnce(res({ error: "name 'peers' is reserved by the gateway" }, false, 400));
  render(<Services />);
  await screen.findByText('No services yet.');

  await userEvent.type(screen.getByLabelText('Name'), 'peers');
  await userEvent.type(screen.getByLabelText('Address inside your network'), 'http://x:1');
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('reserved');
});

const social = {
  ...guestbook,
  id: 'svc-3',
  name: 'social',
  tier: 'managed',
  upstreamUrl: 'http://social:8080',
  exposure: 'host',
  app: 'gotosocial',
};
const socialWeb = {
  ...social,
  id: 'svc-4',
  name: 'social-web',
  upstreamUrl: 'http://social-web:8080',
  app: 'phanpy',
  partOf: 'social',
};
const setupInfo = {
  hashDomain: 'abcd1234',
  lanIp: '192.168.4.35',
  appsNetwork: 'idk-apps',
  gatewayIp: '10.10.100.10',
  appsPort: 443,
};

test('a service reached by name opens at its .idknet name, and GoToSocial links to its setup page', async () => {
  fetchMock.mockResolvedValueOnce(res([social]));
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  render(<Services />);
  expect(await screen.findByRole('link', { name: 'Open social' })).toHaveAttribute(
    'href',
    'https://social.abcd1234.idknet/',
  );
  expect(screen.getByRole('link', { name: 'Set up and back up social' })).toHaveAttribute(
    'href',
    '/services/social/setup',
  );
});

test('each service that friends reach shows the paths that they can not reach, and a service closed to friends shows none', async () => {
  fetchMock.mockResolvedValueOnce(
    res([
      { ...guestbook, openToFriends: true, friendRefusedPaths: [] },
      { ...social, openToFriends: true, friendRefusedPaths: ['auth', 'api'] },
      { ...social, id: 'svc-6', name: 'notes', enabled: false, openToFriends: true, friendRefusedPaths: ['admin'] },
      {
        ...socialWeb,
        id: 'svc-5',
        name: 'notes-web',
        partOf: null,
        openToFriends: false,
        friendRefusedPaths: ['auth'],
      },
    ]),
  );
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  render(<Services />);

  expect(await screen.findByText('Friends can not reach: /auth, /api')).toBeInTheDocument();
  expect(screen.getByText('Friends can reach every path. The app checks its own pages.')).toBeInTheDocument();
  expect(screen.getByText('When it is on, friends can not reach: /admin')).toBeInTheDocument();
  expect(screen.queryByText('Friends can not reach: /auth')).toBeNull();
});

test('the add section offers GoToSocial', async () => {
  fetchMock.mockResolvedValueOnce(res([]));
  render(<Services />);
  expect(await screen.findByRole('link', { name: 'GoToSocial' })).toHaveAttribute('href', '/services/add/gotosocial');
});

test('removing GoToSocial asks the node to remove it with its web client', async () => {
  vi.stubGlobal('confirm', () => true);
  fetchMock.mockResolvedValueOnce(res([social, socialWeb]));
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  fetchMock.mockResolvedValueOnce(res({ ok: true }));
  fetchMock.mockResolvedValueOnce(res([]));
  render(<Services />);
  await screen.findByText('social');

  await userEvent.click(screen.getByRole('button', { name: 'Remove social' }));

  await screen.findByText('No services yet.');
  const deletes = fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE').map(([url]) => url);
  expect(deletes).toEqual(['/services/apps/gotosocial/social']);
});

test('GoToSocial and its web client show as one app, with a link to each', async () => {
  fetchMock.mockResolvedValueOnce(res([social, socialWeb]));
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  render(<Services />);
  await screen.findByText('social');

  expect(screen.queryByText('social-web')).toBeNull();
  expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(1);
  expect(screen.getAllByRole('link', { name: /^Open/ }).map((a) => a.getAttribute('href'))).toEqual([
    'https://social.abcd1234.idknet/',
    'https://social-web.abcd1234.idknet/',
  ]);
});

test('turning off GoToSocial turns off its web client too', async () => {
  fetchMock.mockResolvedValueOnce(res([social, socialWeb]));
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  fetchMock.mockResolvedValueOnce(res({ ok: true }));
  fetchMock.mockResolvedValueOnce(res({ ok: true }));
  fetchMock.mockResolvedValue(res([]));
  render(<Services />);
  await screen.findByText('social');

  await userEvent.click(screen.getByRole('button', { name: 'Turn off social' }));

  await screen.findByText('No services yet.');
  const puts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT');
  expect(puts.map(([url]) => url)).toEqual(['/services/social', '/services/social-web']);
  expect(puts.map(([, init]) => JSON.parse(init.body))).toEqual([{ enabled: false }, { enabled: false }]);
});

test('if the web client does not turn off, the page says so', async () => {
  fetchMock.mockResolvedValueOnce(res([social, socialWeb]));
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  fetchMock.mockResolvedValueOnce(res({ ok: true }));
  fetchMock.mockResolvedValueOnce(res({}, false, 500));
  fetchMock.mockResolvedValue(res([{ ...social, enabled: false }, socialWeb]));
  render(<Services />);
  await screen.findByText('social');

  await userEvent.click(screen.getByRole('button', { name: 'Turn off social' }));

  expect(await screen.findByRole('alert')).toHaveTextContent('Could not turn the web client of social off');
});

test('the web client shows as off when the app is on and the client is off', async () => {
  fetchMock.mockResolvedValueOnce(res([social, { ...socialWeb, enabled: false }]));
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  render(<Services />);
  await screen.findByText('social');

  expect(screen.getAllByRole('link', { name: /^Open/ })).toHaveLength(1);
  expect(screen.getByText(/Web client:/)).toHaveTextContent('Web client: (off)');
});

test('a web client that belongs to no app shows as its own row, even with a matching name', async () => {
  fetchMock.mockResolvedValueOnce(res([social, { ...socialWeb, partOf: null }]));
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  render(<Services />);

  expect(await screen.findByText('social-web')).toBeInTheDocument();
  expect(screen.getAllByRole('button', { name: /^Remove/ })).toHaveLength(2);
});

test('turning GoToSocial on turns its web client on too', async () => {
  fetchMock.mockResolvedValueOnce(
    res([
      { ...social, enabled: false },
      { ...socialWeb, enabled: false },
    ]),
  );
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  fetchMock.mockResolvedValue(res({ ok: true }));
  render(<Services />);
  await screen.findByText('social');

  await userEvent.click(screen.getByRole('button', { name: 'Turn on social' }));

  const puts = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PUT');
  expect(puts.map(([, init]) => JSON.parse(init.body))).toEqual([{ enabled: true }, { enabled: true }]);
});

test('you can add an app reached by its own name, and the form says which name it gets', async () => {
  fetchMock.mockResolvedValueOnce(res([]));
  fetchMock.mockResolvedValueOnce(res({ ...social, id: 'svc-7', name: 'notes' }, true, 201));
  fetchMock.mockResolvedValueOnce(res([]));
  render(<Services />);
  await screen.findByText('No services yet.');

  await userEvent.type(screen.getByLabelText('Name'), 'notes');
  await userEvent.type(screen.getByLabelText('Address inside your network'), 'http://notes:8080');
  await userEvent.selectOptions(screen.getByLabelText('Reach it at'), 'A name of its own');
  expect(screen.getByLabelText('Reach it at')).toHaveAccessibleDescription(/In the easy way/);
  expect(screen.getByText(/In the easy way, it opens at its name under your Duck DNS name/)).toBeInTheDocument();
  await userEvent.click(screen.getByRole('button', { name: 'Add' }));

  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
  const [, init] = fetchMock.mock.calls[1];
  expect(JSON.parse(init.body)).toMatchObject({ name: 'notes', exposure: 'host' });
});

test('an app with a public name shows it, and opens at it', async () => {
  fetchMock.mockResolvedValueOnce(res([{ ...social, app: null, publicHost: 'social.alice.duckdns.org' }]));
  fetchMock.mockResolvedValueOnce(res(setupInfo));
  render(<Services />);
  expect(await screen.findByRole('link', { name: 'Open social' })).toHaveAttribute(
    'href',
    'https://social.alice.duckdns.org/',
  );
  expect(screen.getByText('Public name: social.alice.duckdns.org')).toBeInTheDocument();
});

test('an app with a public name opens at the port that the router opens for the public apps door', async () => {
  fetchMock.mockResolvedValueOnce(res([{ ...social, app: null, publicHost: 'social.alice.duckdns.org' }]));
  fetchMock.mockResolvedValueOnce(res({ ...setupInfo, appsPort: 9445, publicAppsPort: 8446 }));
  render(<Services />);
  expect(await screen.findByRole('link', { name: 'Open social' })).toHaveAttribute(
    'href',
    'https://social.alice.duckdns.org:8446/',
  );
});
