import { useState, useEffect } from 'react';
import { getGatewayUrl, setGatewayUrl } from '../lib/gateway-url.ts';

/**
 * The home address: where this device finds your node when it is away from home. The
 * road screen keeps it current from each sign-in, and saving the host in Settings
 * updates it at home. When your home IP changes while you are away, you paste the new
 * address here, and the device keeps working with no new enrollment. Stored in
 * IndexedDB on this device, not on the node.
 *
 * Defaults to the node's public address, because device RPC lives on the peer door,
 * not on the admin address the app is usually installed from.
 */
export function ThisDevice({
  defaultUrl,
  onSaved,
}: {
  defaultUrl: string;
  /** Called after a save, so the road screen can sign in again at the new address. */
  onSaved?: () => void;
}) {
  const [url, setUrl] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    getGatewayUrl().then((stored) => {
      setUrl(stored ?? defaultUrl);
      setLoaded(true);
    });
  }, [defaultUrl]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    await setGatewayUrl(url.trim());
    setSaved(true);
    onSaved?.();
  }

  // Show nothing until the stored value is read, so the default does not flash first.
  if (!loaded) return null;

  return (
    <section>
      <h3>Home address</h3>
      <p>
        Where this device finds your node. It updates each time the device connects. If your home IP changes while you
        are away, your node emails you the new address, if you set up email in Settings. Paste it here. You don&apos;t
        need to enroll this device again.
      </p>
      <form onSubmit={handleSave}>
        <label htmlFor="gateway-url">Home address</label>{' '}
        <input
          id="gateway-url"
          type="url"
          value={url}
          onChange={(e) => {
            setUrl(e.target.value);
            setSaved(false);
          }}
          placeholder="https://your-node:8443"
          size={32}
        />{' '}
        <button type="submit" disabled={!url.trim()}>
          Save
        </button>
        {saved && <span role="status"> Saved.</span>}
      </form>
    </section>
  );
}
