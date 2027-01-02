// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';

const navigateMock = vi.hoisted(() => vi.fn());

vi.mock('@tanstack/react-router', () => ({
  Outlet: () => <p>Dashboard page</p>,
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
  useNavigate: () => navigateMock,
  useLocation: () => ({ pathname: '/' }),
}));

// DeviceView has its own tests. Here it only marks that the road screen rendered.
vi.mock('./pages/DeviceView.tsx', () => ({
  DeviceView: (props: { roadOnly?: boolean; defaultGatewayUrl: string }) => (
    <p>{props.roadOnly ? `Road-only screen at ${props.defaultGatewayUrl}` : 'Road screen page'}</p>
  ),
}));

vi.mock('./lib/road-only.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/road-only.ts')>()),
  goToTrustPage: vi.fn(),
}));

vi.mock('./lib/device-key.ts', () => ({
  getDeviceKey: vi.fn(),
}));

vi.mock('./lib/ca-check-in.ts', () => ({
  checkInCa: vi.fn(async () => true),
}));

import { App } from './App.tsx';
import { AppProvider } from './context.tsx';
import { getDeviceKey } from './lib/device-key.ts';
import { checkInCa } from './lib/ca-check-in.ts';
import { goToTrustPage } from './lib/road-only.ts';

const fetchMock = vi.fn();
const dummyKey = {} as CryptoKeyPair;

beforeEach(() => {
  fetchMock.mockReset();
  navigateMock.mockReset();
  localStorage.clear();
  vi.mocked(getDeviceKey).mockReset();
  vi.mocked(checkInCa).mockClear();
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  document.querySelector('meta[name="idk-road-screen"]')?.remove();
  vi.mocked(goToTrustPage).mockClear();
});

/** The mark that the public apps door puts in the page. */
function onAppsDoor() {
  const meta = document.createElement('meta');
  meta.name = 'idk-road-screen';
  meta.content = 'apps-door';
  document.head.append(meta);
}

function renderApp() {
  return render(
    <AppProvider>
      <App />
    </AppProvider>,
  );
}

/** A request that never answers until the app gives up on it, like a home address seen from the road. */
function hangingFetch(_path: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
}

test('away from home, a phone with a device key shows the road screen', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();
  expect(await screen.findByText('Road screen page')).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('away from home, an install with no device key says it cannot reach the node', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();
  expect(await screen.findByRole('alert')).toHaveTextContent(/Can not reach your node/);
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
});

test('a phone with a device key shows the road screen at once, before the home address answers', async () => {
  fetchMock.mockImplementation(hangingFetch);
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();

  expect(await screen.findByText('Road screen page')).toBeInTheDocument();
  expect(screen.queryByText(/home network/)).not.toBeInTheDocument();
});

test('an install with no device key waits for the home address, and stops after a few seconds', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  fetchMock.mockImplementation(hangingFetch);
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();
  expect(screen.getByText('Loading…')).toBeInTheDocument();

  await act(async () => {
    await vi.advanceTimersByTimeAsync(5_000);
  });

  vi.useRealTimers();
  expect(await screen.findByRole('alert')).toHaveTextContent(/Can not reach your node/);
});

/** The home address answers, with or without a password session. */
function atHome(loggedIn: boolean) {
  fetchMock.mockImplementation(async (path: string) =>
    String(path).includes('/auth/status')
      ? new Response(JSON.stringify({ setup: true, loggedIn }))
      : new Response(JSON.stringify({ nickname: 'alice', publicKey: 'pk' })),
  );
}

test('at home with no password session, the road screen says so, and Open the dashboard goes to sign-in', async () => {
  atHome(false);
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();

  expect(await screen.findByText(/You are on your home network/)).toBeInTheDocument();
  expect(screen.getByText('Road screen page')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Open the dashboard' }));

  expect(navigateMock).toHaveBeenCalledWith({ to: '/login' });
  expect(screen.queryByText('Road screen page')).not.toBeInTheDocument();
  expect(localStorage.getItem('idknet-start-view')).toBe('dashboard');
});

test('at home with a password session, the app opens the dashboard, which offers the road screen', async () => {
  atHome(true);
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();

  expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
  expect(screen.queryByText('Road screen page')).not.toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Road screen' }));

  expect(screen.getByText('Road screen page')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Open the dashboard' })).toBeInTheDocument();
  expect(localStorage.getItem('idknet-start-view')).toBe('road');
});

test('the app remembers the road screen as your choice, even at home with a password session', async () => {
  localStorage.setItem('idknet-start-view', 'road');
  atHome(true);
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();

  expect(await screen.findByText(/You are on your home network/)).toBeInTheDocument();
  expect(screen.getByText('Road screen page')).toBeInTheDocument();
  expect(screen.queryByText('Dashboard page')).not.toBeInTheDocument();
});

test('a computer with no device key gets no Road screen button', async () => {
  atHome(true);
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();

  expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Road screen' })).not.toBeInTheDocument();
});

test('a device signed in with the password still runs the CA test once', async () => {
  fetchMock.mockImplementation(async (path: string) =>
    String(path).includes('/auth/status')
      ? new Response(JSON.stringify({ setup: true, loggedIn: true }))
      : new Response(JSON.stringify({ nickname: 'alice', publicKey: 'pk' })),
  );
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();

  await vi.waitFor(() => expect(checkInCa).toHaveBeenCalledWith(dummyKey));
  await waitFor(() => expect(screen.queryByText('Road screen page')).not.toBeInTheDocument());
  expect(checkInCa).toHaveBeenCalledOnce();
});

test('an install with no device key runs no CA test', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();

  await screen.findByRole('alert');
  expect(checkInCa).not.toHaveBeenCalled();
});

test('before setup, the page shows no navigation, because there is no page to go to', async () => {
  fetchMock.mockImplementation(async (path: string) =>
    String(path).includes('/auth/status')
      ? new Response(JSON.stringify({ setup: false, loggedIn: false }))
      : new Response(JSON.stringify({ nickname: 'alice', publicKey: 'pk' })),
  );
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();

  expect(await screen.findByText('Dashboard page')).toBeInTheDocument();
  expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  // The redirect runs in an effect after the render, so wait for it.
  await waitFor(() => expect(navigateMock).toHaveBeenCalledWith({ to: '/setup' }));
});

test('after setup, the page shows the navigation', async () => {
  atHome(true);
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();

  expect(await screen.findByRole('navigation', { name: 'Main' })).toBeInTheDocument();
});

test('on the public apps door, a device with a key gets only the road screen, at its own address', async () => {
  onAppsDoor();
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();

  expect(await screen.findByText(`Road-only screen at ${window.location.origin}`)).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByText(/home network/)).not.toBeInTheDocument();
});

test('on the public apps door, the app never asks the admin API, and runs no CA test', async () => {
  onAppsDoor();
  vi.mocked(getDeviceKey).mockResolvedValue(dummyKey);
  renderApp();

  await screen.findByText(/Road-only screen/);
  expect(fetchMock).not.toHaveBeenCalled();
  expect(checkInCa).not.toHaveBeenCalled();
});

test('on the public apps door, a device with no key goes to the trust page, never to the password login', async () => {
  onAppsDoor();
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();

  await waitFor(() => expect(goToTrustPage).toHaveBeenCalledOnce());
  expect(screen.getByRole('link', { name: 'Trust this device' })).toHaveAttribute(
    'href',
    '/.idk-door/trust?next=%2Fadmin%2F',
  );
  expect(fetchMock).not.toHaveBeenCalled();
  expect(navigateMock).not.toHaveBeenCalled();
  expect(screen.queryByText(/Can not reach your node/)).not.toBeInTheDocument();
});

test('away from the public apps door, the app does not go to the trust page', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  vi.mocked(getDeviceKey).mockResolvedValue(null);
  renderApp();

  await screen.findByRole('alert');
  expect(goToTrustPage).not.toHaveBeenCalled();
});
