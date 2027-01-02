import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';
import { getDeviceKey } from './lib/device-key.ts';
import { isRoadOnly } from './lib/road-only.ts';

// Away from home, the install address can hang for minutes before the phone gives
// up. Five seconds is enough for a slow node on the home network, and short enough
// that the road screen appears quickly when the node is out of reach.
const NODE_TIMEOUT_MS = 5_000;

interface AuthStatus {
  setup: boolean;
  loggedIn: boolean;
  /** 'admin' for a password session, 'device' for a trusted-device session, null when logged out. */
  scope?: 'admin' | 'device' | null;
}

interface Identity {
  nickname: string;
  publicKey: string;
  /** The node's public address: where device requests go by default. */
  endpoint: string | null;
}

interface AppContextType {
  auth: AuthStatus | null;
  identity: Identity | null;
  /** True when the node couldn't be reached (e.g. still booting on first plug-in). */
  authError: boolean;
  /** This install's device key, if enrolled. Undefined while the app reads it, at start. */
  deviceKey: CryptoKeyPair | null | undefined;
  /** True on the public apps door: the app shows only the road screen, and has no admin API. */
  roadOnly: boolean;
  checkAuth: () => Promise<AuthStatus>;
  refreshIdentity: () => Promise<void>;
}

const AppContext = createContext<AppContextType>({
  auth: null,
  identity: null,
  authError: false,
  deviceKey: undefined,
  roadOnly: false,
  checkAuth: async () => ({ setup: false, loggedIn: false }),
  refreshIdentity: async () => {},
});

export function useAppContext() {
  return useContext(AppContext);
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);
  const [authError, setAuthError] = useState(false);
  const [deviceKey, setDeviceKey] = useState<CryptoKeyPair | null | undefined>(undefined);
  // The page says where it came from, and that does not change while the app runs.
  const [roadOnly] = useState(isRoadOnly);

  const refreshIdentity = useCallback(async () => {
    try {
      setIdentity(await fetchIdentity());
    } catch {
      // Identity fetch is best-effort
    }
  }, []);

  const checkAuth = useCallback(async () => {
    let status: AuthStatus;

    try {
      const res = await fetchFromNode('/auth/status');

      if (!res.ok) throw new Error(`auth/status returned ${res.status}`);

      status = await res.json();
      setAuthError(false);
    } catch {
      // The node may still be booting (the first-plug-in moment), or the phone is
      // away from home and the install address is out of reach. Flag it so the UI
      // can offer a retry. A phone with a device key still gets the road screen,
      // because the road screen talks to the gateway URL, not the install address.
      setAuthError(true);
      return { setup: false, loggedIn: false };
    }

    setAuth(status);
    // Read the key again: you may have just enrolled this device.
    setDeviceKey(await findDeviceKey());

    try {
      const fetched = await fetchIdentity();

      // A logged-out visitor gets the nickname and the public address, both public, but not the key.
      setIdentity(
        status.loggedIn ? fetched : { nickname: fetched.nickname, publicKey: '', endpoint: fetched.endpoint },
      );
    } catch {
      // Identity fetch is best-effort.
      setIdentity(null);
    }

    return status;
  }, []);

  // Read the device key at once, without waiting for the home address: with a key,
  // the app shows the road screen while the home address may take seconds to answer.
  // On the public apps door there is no admin API, so the app never asks it.
  useEffect(() => {
    void findDeviceKey().then(setDeviceKey);

    if (!roadOnly) checkAuth();
  }, [checkAuth, roadOnly]);

  return (
    <AppContext.Provider value={{ auth, identity, authError, deviceKey, roadOnly, checkAuth, refreshIdentity }}>
      {children}
    </AppContext.Provider>
  );
}

/**
 * Fetch a path on the install address, and give up after NODE_TIMEOUT_MS.
 * Without the limit, the app waits minutes on "Loading…" when the node is out of reach.
 *
 * @complexity O(1) network round trip
 */
async function fetchFromNode(path: string): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), NODE_TIMEOUT_MS);

  try {
    return await fetch(path, { signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * This install's device key, or null when it has none or storage fails.
 * @complexity O(1) (one IndexedDB read)
 */
async function findDeviceKey(): Promise<CryptoKeyPair | null> {
  try {
    return await getDeviceKey();
  } catch {
    return null;
  }
}

async function fetchIdentity(): Promise<Identity> {
  const res = await fetchFromNode('/identity');
  const data = await res.json();

  return {
    nickname: data.nickname,
    publicKey: data.publicKey ?? '',
    endpoint: data.contactCard?.endpoints?.[0] ?? data.nodeUrl ?? null,
  };
}
