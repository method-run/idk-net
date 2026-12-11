// @vitest-environment happy-dom
import { test, expect, vi, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { QrScanner } from './QrScanner.tsx';
import { createFrameReader } from '../lib/qr-scan.ts';

const realMediaDevices = navigator.mediaDevices;

afterEach(() => {
  Object.defineProperty(navigator, 'mediaDevices', { value: realMediaDevices, configurable: true });
  vi.unstubAllGlobals();
});

test('with no camera API, says to paste the card instead', async () => {
  Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
  render(<QrScanner onResult={vi.fn()} onCancel={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/Paste the card instead/);
  expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
});

test('when you refuse the camera, says how to allow it', async () => {
  const getUserMedia = vi.fn(async () => {
    throw new Error('NotAllowedError');
  });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  render(<QrScanner onResult={vi.fn()} onCancel={vi.fn()} />);
  expect(await screen.findByRole('alert')).toHaveTextContent(/Allow camera use for this app/);
  expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: 'environment' } });
});

test("uses the browser's own QR reader when it has one", async () => {
  const detect = vi.fn(async () => [{ rawValue: '{"nickname":"bob"}' }]);
  vi.stubGlobal(
    'BarcodeDetector',
    class {
      detect = detect;
    },
  );
  const read = await createFrameReader();
  expect(await read({} as HTMLVideoElement)).toBe('{"nickname":"bob"}');
});
