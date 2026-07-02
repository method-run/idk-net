import { createContext, useContext, useState, useCallback, useEffect, type ReactNode } from 'react';

interface AuthStatus {
  setup: boolean;
  loggedIn: boolean;
}

interface Identity {
  nickname: string;
  publicKey: string;
}

interface AppContextType {
  auth: AuthStatus | null;
  identity: Identity | null;
  /** True when the node couldn't be reached (e.g. still booting on first plug-in). */
  authError: boolean;
  checkAuth: () => Promise<AuthStatus>;
  refreshIdentity: () => Promise<void>;
}

const AppContext = createContext<AppContextType>({
  auth: null,
  identity: null,
  authError: false,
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
      const res = await fetch('/auth/status');

      if (!res.ok) throw new Error(`auth/status returned ${res.status}`);

      status = await res.json();
      setAuthError(false);
    } catch {
      // The node may still be booting (the first-plug-in moment) or briefly
      // unreachable. Flag it so the UI can offer a retry instead of leaving the
      // whole app stuck on "Loading…" forever.
      setAuthError(true);
      return { setup: false, loggedIn: false };
    }

    setAuth(status);

    try {
      const fetched = await fetchIdentity();

      // Logged-out visitors get the nickname (public) but not the public key.
      setIdentity(status.loggedIn ? fetched : { nickname: fetched.nickname, publicKey: '' });
    } catch {
      // Identity fetch is best-effort.
      setIdentity(null);
    }

    return status;
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  return (
    <AppContext.Provider value={{ auth, identity, authError, checkAuth, refreshIdentity }}>
      {children}
    </AppContext.Provider>
  );
}

async function fetchIdentity(): Promise<Identity> {
  const res = await fetch('/identity');
  return res.json();
}
