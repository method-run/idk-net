import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { shareMessage } from '../lib/code-text.ts';

/**
 * Your code as a QR code, for a friend to scan, with a Share button for a friend far away.
 * Used on the dashboard home page, on the road screen, and after you add a friend.
 */
export function MyCode({
  codeText,
  heading = 'My code',
  savedAt = null,
}: {
  codeText: string;
  heading?: string;
  /** Set when this is the phone's saved copy, not the code from a sign-in. */
  savedAt?: string | null;
}) {
  const [qr, setQr] = useState('');
  const [result, setResult] = useState('');

  useEffect(() => {
    let cancelled = false;

    QRCode.toDataURL(codeText, { errorCorrectionLevel: 'M' })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [codeText]);

  // The share sheet where the browser has one (phones); else copy the same text.
  async function share() {
    setResult('');
    const text = shareMessage(codeText);

    if (navigator.share) {
      try {
        await navigator.share({ text });
        return;
      } catch (err) {
        // The person closed the share sheet.
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }

    try {
      await navigator.clipboard.writeText(text);
      setResult('Copied. Paste it in a message to your friend.');
    } catch {
      setResult('Could not copy. Select the code below and copy it.');
    }
  }

  return (
    <section>
      <h2>{heading}</h2>
      <p>To make a friend, let them scan this code. Then scan theirs.</p>
      {savedAt && <p role="note">Offline copy, saved {new Date(savedAt).toLocaleDateString()}</p>}
      {qr && <img src={qr} alt="My code as a QR code" style={{ width: '100%', maxWidth: '16rem' }} />}
      <p>
        <button
          type="button"
          onClick={() => {
            void share();
          }}
        >
          Share my code
        </button>
      </p>
      <details>
        <summary>Show the code as text</summary>
        <code style={{ wordBreak: 'break-all' }}>{codeText}</code>
      </details>
      {result && <p role="status">{result}</p>}
    </section>
  );
}
