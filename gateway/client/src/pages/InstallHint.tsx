import { useEffect, useState } from 'react';

/** Chrome's install offer. TypeScript's DOM types do not have it yet. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
}

/**
 * True when the app runs installed, not in a browser tab.
 *
 * @complexity O(1)
 */
function isInstalled(): boolean {
  const standalone = typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches;

  return standalone || (navigator as { standalone?: boolean }).standalone === true;
}

/**
 * True on an iPhone or iPad. An iPad says it is a Mac, but a Mac has no touch screen.
 *
 * @complexity O(1)
 */
function isAppleMobile(): boolean {
  return (
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  );
}

/**
 * Tell how to install the app, when the road screen is open in a browser tab. Android's
 * browser offers an Install button; an iPhone or iPad installs from Share; other browsers
 * install from their menu.
 */
export function InstallHint() {
  const [installed, setInstalled] = useState(isInstalled);
  const [offer, setOffer] = useState<InstallPromptEvent | null>(null);

  useEffect(() => {
    const onOffer = (event: Event) => {
      // Keep the offer for the Install button, in place of the browser's own banner.
      event.preventDefault();
      setOffer(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setOffer(null);
    };

    window.addEventListener('beforeinstallprompt', onOffer);
    window.addEventListener('appinstalled', onInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', onOffer);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  if (installed) return null;

  if (offer) {
    return (
      <p>
        <button
          type="button"
          onClick={() => {
            // An offer works once.
            setOffer(null);
            void offer.prompt();
          }}
        >
          Install
        </button>{' '}
        this app, so it opens from your home screen.
      </p>
    );
  }

  if (isAppleMobile()) return <p>To install this app, tap Share, then Add to Home Screen.</p>;

  return <p>Install this app from your browser&apos;s menu.</p>;
}
