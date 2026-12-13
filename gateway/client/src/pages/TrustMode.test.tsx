// @vitest-environment happy-dom
import { test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TrustModeSection, LeaveEasyWarning, type TrustStatus } from './TrustMode.tsx';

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

const PRIVATE: TrustStatus = {
  trustMode: 'private',
  lanIp: '192.168.1.20',
  hasCert: false,
  notAfter: null,
  lastAttemptAt: null,
  lastError: null,
};
const EASY: TrustStatus = { ...PRIVATE, trustMode: 'easy', hasCert: true, notAfter: '2027-03-01T00:00:00.000Z' };
const AT_HOME = { hostname: '192.168.1.20', port: '8444' };
const ON_DUCK = { hostname: 'alice.duckdns.org', port: '8444' };

test('without Duck DNS, the easy way is off, and the page says what it needs', () => {
  render(<TrustModeSection status={PRIVATE} hasDuckdns={false} onSaved={vi.fn()} location={AT_HOME} />);

  expect(screen.getByRole('radio', { name: /Private/ })).toBeChecked();
  expect(screen.getByRole('radio', { name: /Easy/ })).toBeDisabled();
  expect(screen.getByText(/Set up Duck DNS under Host first/)).toBeInTheDocument();
});

test('choosing the easy way saves it at once, and says the certificate takes a minute or two', async () => {
  fetchMock.mockResolvedValueOnce(res({ trustMode: 'easy' }));
  const onSaved = vi.fn();
  render(<TrustModeSection status={PRIVATE} hasDuckdns onSaved={onSaved} location={AT_HOME} />);

  await userEvent.click(screen.getByRole('radio', { name: /Easy/ }));

  expect(fetchMock).toHaveBeenCalledWith('/identity/trust-mode', {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ mode: 'easy' }),
  });
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
  expect(screen.getByText(/takes a minute or two/)).toBeInTheDocument();
});

test('in the easy way, the page shows when the certificate runs out, and the last error', () => {
  render(
    <TrustModeSection
      status={{ ...EASY, lastAttemptAt: '2026-12-01T03:00:00.000Z', lastError: 'Duck DNS refused the TXT record' }}
      hasDuckdns
      onSaved={vi.fn()}
      location={AT_HOME}
    />,
  );

  expect(screen.getByText(/^Certificate valid until /)).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('The last attempt failed: Duck DNS refused the TXT record');
});

test('choosing private from the easy way warns first, offers the CA, and saves only on confirm', async () => {
  fetchMock.mockResolvedValue(res({}));
  const onSaved = vi.fn();
  render(<TrustModeSection status={EASY} hasDuckdns onSaved={onSaved} location={AT_HOME} />);

  await userEvent.click(screen.getByRole('radio', { name: /Private/ }));

  expect(screen.getByText(/Each device must install your personal CA/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Download the CA' })).toHaveAttribute('href', '/identity/ca-cert');
  expect(fetchMock).not.toHaveBeenCalledWith('/identity/trust-mode', expect.anything());

  await userEvent.click(screen.getByRole('button', { name: 'Switch to private' }));

  expect(fetchMock).toHaveBeenCalledWith('/identity/trust-mode', expect.objectContaining({ method: 'PUT' }));
  await waitFor(() => expect(onSaved).toHaveBeenCalled());
});

test('on a Duck DNS address, the warning says it stops working and links to the LAN address', async () => {
  fetchMock.mockResolvedValue(res({})); // the LAN check succeeds: this browser trusts the CA
  render(
    <LeaveEasyWarning
      lanIp="192.168.1.20"
      location={ON_DUCK}
      confirmLabel="Go"
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.getByText(/This address stops working/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'https://192.168.1.20:8444/admin/settings' })).toHaveAttribute(
    'href',
    'https://192.168.1.20:8444/admin/settings',
  );
  await waitFor(() =>
    expect(fetchMock).toHaveBeenCalledWith('https://192.168.1.20:8444/identity', { mode: 'no-cors' }),
  );
  expect(screen.queryByText(/does not trust your personal CA yet/)).toBeNull();
});

test('when this browser can not reach the LAN address, the warning asks to install the CA first', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  render(
    <LeaveEasyWarning
      lanIp="192.168.1.20"
      location={ON_DUCK}
      confirmLabel="Go"
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(await screen.findByText(/does not trust your personal CA yet/)).toBeInTheDocument();
});

test('cancel leaves the easy way on', async () => {
  const onCancel = vi.fn();
  render(
    <LeaveEasyWarning lanIp={null} location={AT_HOME} confirmLabel="Go" onConfirm={vi.fn()} onCancel={onCancel} />,
  );

  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

  expect(onCancel).toHaveBeenCalled();
});
