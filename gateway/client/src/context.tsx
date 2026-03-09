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
      const idRes = await fetch('/identity');
      setIdentity(await idRes.json());
    } catch {
      // Identity fetch is best-effort
    }
  }, []);

  const checkAuth = useCallback(async () => {
    const res = await fetch('/auth/status');
    const status: AuthStatus = await res.json();
    setAuth(status);

    if (status.loggedIn) {
      await refreshIdentity();
    } else {
      setIdentity(null);
    }

    return status;
  }, [refreshIdentity]);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  return (
    <AppContext.Provider value={{ auth, identity, checkAuth, refreshIdentity }}>
      {children}
    </AppContext.Provider>
  );
}
