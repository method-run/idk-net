// @vitest-environment happy-dom
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { InstallHint } from './InstallHint.tsx';

afterEach(() => {
  vi.restoreAllMocks();
});

test('in another browser, says to install from the menu', () => {
  render(<InstallHint />);

  expect(screen.getByText("Install this app from your browser's menu.")).toBeInTheDocument();
});

test('on an iPhone, says to tap Share, then Add to Home Screen', () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
  render(<InstallHint />);

  expect(screen.getByText('To install this app, tap Share, then Add to Home Screen.')).toBeInTheDocument();
});

test("on Android, the browser's install offer becomes an Install button", async () => {
  render(<InstallHint />);

  const prompt = vi.fn(async () => {});
  const offer = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), { prompt });

  act(() => {
    window.dispatchEvent(offer);
  });

  expect(offer.defaultPrevented).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: 'Install' }));
  expect(prompt).toHaveBeenCalledOnce();
});

test('once installed, says nothing', () => {
  render(<InstallHint />);

  act(() => {
    window.dispatchEvent(new Event('appinstalled'));
  });

  expect(screen.queryByText(/install/i)).not.toBeInTheDocument();
});
