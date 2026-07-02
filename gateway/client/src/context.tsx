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
  checkAuth: () => Promise<AuthStatus>;
  refreshIdentity: () => Promise<void>;
}

const AppContext = createContext<AppContextType>({
  auth: null,
  identity: null,
  checkAuth: async () => ({ setup: false, loggedIn: false }),
  refreshIdentity: async () => {},
});

export function useAppContext() {
  return useContext(AppContext);
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);

  const refreshIdentity = useCallback(async () => {
    try {
      setIdentity(await fetchIdentity());
    } catch {
      // Identity fetch is best-effort
    }
  }, []);

  const checkAuth = useCallback(async () => {
    const res = await fetch('/auth/status');
    const status: AuthStatus = await res.json();
    setAuth(status);

    try {
      const fetched = await fetchIdentity();

      // Logged-out visitors get the nickname (public) but not the public key.
      if (status.loggedIn) {
        setIdentity(fetched);
      } else {
        setIdentity({ nickname: fetched.nickname, publicKey: '' });
      }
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
    <AppContext.Provider value={{ auth, identity, checkAuth, refreshIdentity }}>
      {children}
    </AppContext.Provider>
  );
}

async function fetchIdentity(): Promise<Identity> {
  const res = await fetch('/identity');
  return res.json();
}
