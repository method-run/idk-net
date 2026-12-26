// @vitest-environment happy-dom
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, within, fireEvent } from '@testing-library/react';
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
  names: [],
  notAfter: null,
  lastAttemptAt: null,
  lastError: null,
};
const EASY: TrustStatus = {
  ...PRIVATE,
  trustMode: 'easy',
  hasCert: true,
  names: ['alice.duckdns.org'],
  notAfter: '2027-03-01T00:00:00.000Z',
};
const AT_HOME = { hostname: '192.168.1.20', port: '8444' };
const ON_DUCK = { hostname: 'alice.duckdns.org', port: '8444' };

test('without Duck DNS, the easy way is off, and the page says what it needs', () => {
  render(<TrustModeSection status={PRIVATE} hasDuckdns={false} onSaved={vi.fn()} location={AT_HOME} />);

  expect(screen.getByRole('radio', { name: /Private/ })).toBeChecked();
  expect(screen.getByRole('radio', { name: /Easy/ })).toBeDisabled();
  expect(screen.getByText(/The easy way needs a Duck DNS name/)).toBeInTheDocument();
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

  expect(screen.getByText(/^Certificate for alice\.duckdns\.org, valid until /)).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('The last attempt failed: Duck DNS refused the TXT record');
});

describe("the certificate for your apps' public names", () => {
  const show = (status: TrustStatus) =>
    render(<TrustModeSection status={status} hasDuckdns onSaved={vi.fn()} location={AT_HOME} />);
  const NONE = { names: [], notAfter: null, lastAttemptAt: null, lastError: null };

  test('shows its name and end date', () => {
    show({ ...EASY, wildcard: { ...NONE, names: ['*.alice.duckdns.org'], notAfter: '2999-03-01T00:00:00.000Z' } });

    expect(
      screen.getByText(/^Certificate for your apps' public names, \*\.alice\.duckdns\.org, valid until /),
    ).toBeInTheDocument();
  });

  test('says it is on its way while the first certificate is ready', () => {
    show({ ...EASY, wildcard: NONE });

    expect(screen.getByText(/Getting the certificate for your apps' public names/)).toBeInTheDocument();
  });

  test('says it waits for the Duck DNS name when the first certificate is missing or failing', () => {
    show({ ...EASY, hasCert: false, wildcard: NONE });

    expect(screen.getByText(/get their certificate when your Duck DNS name has one/)).toBeInTheDocument();
    expect(screen.queryByText(/after the one above/)).toBeNull();
  });

  test('with an error, shows the error and the last attempt, and no "getting" line', () => {
    show({
      ...EASY,
      wildcard: { ...NONE, lastAttemptAt: '2026-12-01T03:00:00.000Z', lastError: 'Duck DNS said no.' },
    });

    expect(screen.queryByText(/Getting the certificate/)).toBeNull();
    expect(screen.getByRole('alert')).toHaveTextContent(
      "The last attempt for your apps' public names failed: Duck DNS said no. The node tries again each day.",
    );
    expect(screen.getByText(/^Last attempt for your apps' public names:/)).toBeInTheDocument();
  });

  test('warns when it ran out', () => {
    show({ ...EASY, wildcard: { ...NONE, names: ['*.alice.duckdns.org'], notAfter: '2020-01-01T00:00:00.000Z' } });

    expect(screen.getByRole('alert')).toHaveTextContent("The certificate for your apps' public names ran out");
    expect(screen.queryByText(/^Certificate for your apps' public names/)).toBeNull();
  });

  test('is not shown outside the easy mode', () => {
    show({ ...EASY, wildcard: null });

    expect(screen.queryByText(/your apps' public names/)).toBeNull();
  });
});

test('while the certificate does not cover the admin name yet, the page says it is on its way', () => {
  render(<TrustModeSection status={EASY} hasDuckdns adminName="alice-admin" onSaved={vi.fn()} location={AT_HOME} />);

  expect(screen.getByText(/also covers alice-admin\.duckdns\.org/)).toBeInTheDocument();
  expect(screen.queryByRole('link', { name: /alice-admin/ })).toBeNull();
});

test('when the certificate covers the admin name, the page links to it on this port, in a new tab', () => {
  const status = { ...EASY, names: ['alice.duckdns.org', 'alice-admin.duckdns.org'] };
  render(<TrustModeSection status={status} hasDuckdns adminName="alice-admin" onSaved={vi.fn()} location={AT_HOME} />);

  const link = screen.getByRole('link', { name: 'https://alice-admin.duckdns.org:8444/admin/' });
  expect(link).toHaveAttribute('href', 'https://alice-admin.duckdns.org:8444/admin/');
  expect(link).toHaveAttribute('target', '_blank');
  expect(screen.getByText(/^Certificate for alice\.duckdns\.org and alice-admin\.duckdns\.org/)).toBeInTheDocument();
  expect(screen.queryByText(/also covers/)).toBeNull();
});

test('when the certificate covers the admin name, the page tests it in this browser and says it works', async () => {
  fetchMock.mockResolvedValue(res({}));
  const status = { ...EASY, names: ['alice.duckdns.org', 'alice-admin.duckdns.org'] };
  render(<TrustModeSection status={status} hasDuckdns adminName="alice-admin" onSaved={vi.fn()} location={AT_HOME} />);

  expect(await screen.findByText('This browser opens it with no warning.')).toBeInTheDocument();
  expect(fetchMock).toHaveBeenCalledWith(
    'https://alice-admin.duckdns.org:8444/identity',
    expect.objectContaining({ mode: 'no-cors' }),
  );
});

test('when this browser can not open the admin name, the page explains the router fix and can test again', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(res({}));
  const status = { ...EASY, names: ['alice.duckdns.org', 'alice-admin.duckdns.org'] };
  render(<TrustModeSection status={status} hasDuckdns adminName="alice-admin" onSaved={vi.fn()} location={AT_HOME} />);

  expect(await screen.findByRole('alert')).toHaveTextContent(/allow duckdns\.org/);
  await userEvent.click(screen.getByRole('button', { name: 'Test again' }));

  expect(await screen.findByText('This browser opens it with no warning.')).toBeInTheDocument();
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
    expect(fetchMock).toHaveBeenCalledWith(
      'https://192.168.1.20:8444/identity',
      expect.objectContaining({ mode: 'no-cors' }),
    ),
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

test('the warning names the trusted devices that have not shown that they trust the personal CA', () => {
  const props = { lanIp: null, location: AT_HOME, confirmLabel: 'Go', onConfirm: vi.fn(), onCancel: vi.fn() };
  const { rerender } = render(<LeaveEasyWarning {...props} devicesWithoutCa={['DoomPhone', 'DoomPad']} />);

  expect(screen.getByRole('alert')).toHaveTextContent(
    'These trusted devices have not shown that they trust it: DoomPhone, DoomPad.',
  );

  rerender(<LeaveEasyWarning {...props} devicesWithoutCa={[]} />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

test('before you disconnect Duck DNS, the warning names the devices whose road screen uses the name', () => {
  render(
    <LeaveEasyWarning
      lanIp={null}
      location={AT_HOME}
      devicesOnDuckdns={['DoomPhone']}
      confirmLabel="Disconnect Duck DNS"
      onConfirm={vi.fn()}
      onCancel={vi.fn()}
    />,
  );

  expect(screen.getByRole('alert')).toHaveTextContent(
    'These trusted devices find your node on the road by your Duck DNS name: DoomPhone.',
  );
  expect(screen.getByRole('alert')).toHaveTextContent('paste your node');
});

test('in the private way with Duck DNS, the page says browsers trust the name only in the easy way, and offers to turn it on', async () => {
  fetchMock.mockResolvedValueOnce(res({ trustMode: 'easy' }));
  render(<TrustModeSection status={PRIVATE} hasDuckdns onSaved={vi.fn()} location={AT_HOME} />);

  expect(screen.getByRole('note')).toHaveTextContent(/only in the easy way.*Friends' nodes still reach you/);

  await userEvent.click(screen.getByRole('button', { name: 'Turn on the easy way' }));

  expect(fetchMock).toHaveBeenCalledWith('/identity/trust-mode', expect.objectContaining({ method: 'PUT' }));
});

test('before a switch to private, the warning names the devices on the Duck DNS name and tells them to use the IP address', async () => {
  render(
    <TrustModeSection
      status={{ ...EASY, devicesOnDuckdns: ['DoomPhone'] }}
      hasDuckdns
      onSaved={vi.fn()}
      location={AT_HOME}
    />,
  );

  await userEvent.click(screen.getByRole('radio', { name: /Private/ }));

  expect(screen.getByText(/DoomPhone.*still leads to your node, but browsers do not trust it/)).toBeInTheDocument();
});

test('in the easy way with no certificate yet, the page warns that browsers show a warning for the Duck DNS name', () => {
  render(
    <TrustModeSection
      status={{ ...EASY, hasCert: false, notAfter: null }}
      hasDuckdns
      onSaved={vi.fn()}
      location={AT_HOME}
    />,
  );

  expect(screen.getByRole('alert')).toHaveTextContent(/No certificate yet. Browsers show a warning/);
});

test('Escape cancels the warning', async () => {
  const onCancel = vi.fn();
  render(
    <LeaveEasyWarning lanIp={null} location={AT_HOME} confirmLabel="Go" onConfirm={vi.fn()} onCancel={onCancel} />,
  );

  const cancel = new Event('cancel', { cancelable: true });
  fireEvent(screen.getByRole('dialog'), cancel);

  expect(onCancel).toHaveBeenCalled();
  // The parent removes the dialog, so the dialog does not close itself.
  expect(cancel.defaultPrevented).toBe(true);
});

test('when the node refuses the switch to private, the warning shows why, inside the dialog', async () => {
  fetchMock.mockResolvedValue(res({ error: 'Could not save the trust mode' }, false, 500));
  render(<TrustModeSection status={EASY} hasDuckdns onSaved={vi.fn()} location={AT_HOME} />);

  await userEvent.click(screen.getByRole('radio', { name: /Private/ }));
  await userEvent.click(screen.getByRole('button', { name: 'Switch to private' }));

  const dialog = within(screen.getByRole('dialog'));
  expect(await dialog.findByText('Could not save the trust mode')).toHaveAttribute('role', 'alert');
});

test('in the easy way, Settings says to trust each device at the bare Duck DNS name', () => {
  render(<TrustModeSection status={EASY} hasDuckdns duckdnsName="alice" onSaved={vi.fn()} location={AT_HOME} />);

  expect(screen.getByText(/let in only your trusted devices/)).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'https://alice.duckdns.org/.idk-door/trust' })).toHaveAttribute(
    'href',
    'https://alice.duckdns.org/.idk-door/trust',
  );
});

test('in the private way, Settings does not show the note for your apps’ public names', () => {
  render(<TrustModeSection status={PRIVATE} hasDuckdns duckdnsName="alice" onSaved={vi.fn()} location={AT_HOME} />);

  expect(screen.queryByText(/let in only your trusted devices/)).not.toBeInTheDocument();
});
