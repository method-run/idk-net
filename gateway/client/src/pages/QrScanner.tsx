import { useEffect, useRef, useState } from 'react';
import { createFrameReader } from '../lib/qr-scan.ts';

// How often to look at a camera frame. Fast enough to feel instant, slow enough
// to leave the phone's CPU mostly idle.
const SCAN_INTERVAL_MS = 250;

/**
 * Open the back camera and read QR codes until one is found, then stop the camera.
 * Used by the road screen to read a friend's contact card from their screen.
 *
 * @complexity O(w*h) per scanned frame
 */
export function QrScanner({
  onResult,
  onCancel,
  fallback = 'paste the card',
}: {
  onResult: (text: string) => void;
  onCancel: () => void;
  /** What to do without the camera, as in "or <fallback> instead". */
  fallback?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [error, setError] = useState('');
  // The latest callback, so a parent re-render does not restart the camera.
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;

    function stop() {
      stopped = true;
      clearTimeout(timer);
      stream?.getTracks().forEach((t) => t.stop());
    }

    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(`This browser can not use the camera here. ${fallback[0].toUpperCase()}${fallback.slice(1)} instead.`);
        return;
      }

      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      } catch {
        setError(`Could not open the camera. Allow camera use for this app, or ${fallback} instead.`);
        return;
      }

      if (stopped) {
        stop();
        return;
      }

      const video = videoRef.current;

      if (!video) return;

      video.srcObject = stream;
      await video.play().catch(() => {});
      const read = await createFrameReader();

      async function tick() {
        if (stopped || !video) return;

        const text = await read(video).catch(() => null);

        if (text) {
          stop();
          onResultRef.current(text);
          return;
        }

        timer = setTimeout(() => {
          void tick();
        }, SCAN_INTERVAL_MS);
      }

      void tick();
    })();

    return stop;
  }, []);

  return (
    <div>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <video ref={videoRef} muted playsInline aria-label="Camera" style={{ width: '100%', maxWidth: '24rem' }} />
      )}
      <button type="button" onClick={onCancel}>
        {error ? 'Close' : 'Stop scanning'}
      </button>
    </div>
  );
}
