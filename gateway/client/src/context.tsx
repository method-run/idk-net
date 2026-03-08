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
}

const AppContext = createContext<AppContextType>({
  auth: null,
  identity: null,
  checkAuth: async () => ({ setup: false, loggedIn: false }),
});

export function useAppContext() {
  return useContext(AppContext);
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [identity, setIdentity] = useState<Identity | null>(null);

  const checkAuth = useCallback(async () => {
    const res = await fetch('/auth/status');
    const status: AuthStatus = await res.json();
    setAuth(status);

    if (status.loggedIn) {
      try {
        const idRes = await fetch('/identity');
        setIdentity(await idRes.json());
      } catch {
        // Identity fetch is best-effort
      }
    } else {
      setIdentity(null);
    }

    return status;
  }, []);

  useEffect(() => {
    checkAuth();
  }, [checkAuth]);

  return (
    <AppContext.Provider value={{ auth, identity, checkAuth }}>
      {children}
    </AppContext.Provider>
  );
}
