# Slice 8: UI QoL — Route-Based Navigation & Node Name Display

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Add TanStack Router to both clients for URL-based navigation that survives refresh, and display the node name in titles and headings.

**Architecture:** Gateway client moves from manual `useState`-based page switching to TanStack Router with `basepath: '/admin'`. Root layout fetches identity and sets `document.title` dynamically. Guestbook client gets TanStack Router with a single route and the same identity/title pattern. Both servers add SPA fallback (serve `index.html` for unmatched paths). Gateway server moves static serving from `/` to `/admin/` prefix with a root redirect.

**Tech Stack:** TanStack Router (`@tanstack/react-router`), React 19, Fastify (`@fastify/static`), Vitest

---

### Task 1: Gateway Server — `/admin/` Static Prefix + SPA Fallback

Move static file serving from `/` to `/admin/` and add SPA fallback so client-side routes work on refresh.

**Files:**
- Modify: `gateway/server/src/app.ts:55-63` (static prefix, SPA fallback, root redirect)
- Modify: `gateway/server/src/app.test.ts` (update existing test, add SPA fallback tests)

**Step 1: Write failing tests for new behavior**

In `gateway/server/src/app.test.ts`, update the existing static file test and add new tests. The existing test at line 101 (`GET / serves static index.html without auth`) needs to change to test `/admin/` instead.

Add these tests:

```typescript
test('GET /admin/ serves static index.html without auth', async () => {
  const staticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>IDK-Net</h1>');

  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    ownHashDomain: '',
    serviceMap: {},
  });

  const response = await app.inject({
    method: 'GET',
    url: '/admin/',
  });

  await app.close();
  await rm(staticDir, { recursive: true });

  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('IDK-Net');
});

test('GET /admin/settings serves index.html (SPA fallback)', async () => {
  const staticDir = await mkdtemp(join(tmpdir(), 'gateway-static-'));
  await writeFile(join(staticDir, 'index.html'), '<h1>IDK-Net</h1>');

  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    ownHashDomain: '',
    serviceMap: {},
  });

  const response = await app.inject({
    method: 'GET',
    url: '/admin/settings',
  });

  await app.close();
  await rm(staticDir, { recursive: true });

  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('IDK-Net');
});

test('GET / redirects to /admin/', async () => {
  const app = buildApp({
    guestbookUrl: upstreamUrl,
    staticDir: sharedStaticDir,
    jwtSecret: JWT_SECRET,
    authDb: createMockDb(),
    identityService: createIdentityService({ db: createMockIdentityDb(), encryptionSecret: JWT_SECRET }),
    trustStoreDb: createMockTrustStoreDb(),
    ownHashDomain: '',
    serviceMap: {},
  });

  const response = await app.inject({
    method: 'GET',
    url: '/',
  });

  await app.close();

  expect(response.statusCode).toBe(302);
  expect(response.headers.location).toBe('/admin/');
});
```

Remove or replace the old `'GET / serves static index.html without auth'` test.

**Step 2: Run tests to verify they fail**

Run: `cd gateway/server && npx vitest run src/app.test.ts`
Expected: New tests FAIL (static files still at `/`, no SPA fallback, no redirect)

**Step 3: Implement static prefix, SPA fallback, and root redirect**

In `gateway/server/src/app.ts`, modify the `buildApp` function. Change the `fastifyStatic` registration and add SPA fallback + redirect:

```typescript
// Serve gateway admin client at /admin/
app.register(fastifyStatic, {
  root: options.staticDir,
  prefix: '/admin/',
  wildcard: false,
});

// SPA fallback: serve index.html for /admin/* routes that don't match static files
app.get('/admin/*', async (request, reply) => {
  return reply.sendFile('index.html', options.staticDir);
});

// Redirect root to admin UI
app.get('/', async (request, reply) => {
  return reply.redirect('/admin/');
});
```

Key points:
- `prefix: '/admin/'` serves static files under `/admin/`
- `wildcard: false` prevents @fastify/static from registering its own wildcard catch-all, so our explicit `/admin/*` route handles SPA fallback
- Root redirect sends `/` to `/admin/` so existing bookmarks still work

**Step 4: Run tests to verify they pass**

Run: `cd gateway/server && npx vitest run src/app.test.ts`
Expected: All tests PASS

**Step 5: Run full gateway test suite**

Run: `cd gateway/server && npx vitest run`
Expected: All 155+ tests PASS. Watch for any tests that relied on `GET /` serving static files.

**Step 6: Commit**

```bash
git add gateway/server/src/app.ts gateway/server/src/app.test.ts
git commit -m "feat: serve admin client at /admin/ with SPA fallback and root redirect"
```

---

### Task 2: Gateway Client — TanStack Router + Identity Display

Replace manual `useState`-based page switching with TanStack Router. Add identity fetch and dynamic `document.title`.

**Files:**
- Modify: `gateway/client/package.json` (add @tanstack/react-router)
- Modify: `gateway/client/vite.config.ts` (base: '/admin/')
- Create: `gateway/client/src/context.tsx` (AppContext for auth + identity)
- Create: `gateway/client/src/hooks/useTitle.ts` (document.title hook)
- Create: `gateway/client/src/router.tsx` (route definitions)
- Modify: `gateway/client/src/App.tsx` (becomes root layout)
- Modify: `gateway/client/src/main.tsx` (use RouterProvider)
- Modify: `gateway/client/src/pages/Dashboard.tsx` (remove callbacks, simplify)
- Modify: `gateway/client/src/pages/Settings.tsx` (remove onBack, use navigate)
- Modify: `gateway/client/src/pages/Login.tsx` (remove callback, use navigate + context)
- Modify: `gateway/client/src/pages/Setup.tsx` (remove callback, use navigate + context)

**Step 1: Install TanStack Router**

Run: `cd gateway/client && npm install @tanstack/react-router`

**Step 2: Update Vite config**

In `gateway/client/vite.config.ts`, add `base: '/admin/'`:

```typescript
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: '/admin/',
  build: {
    outDir: 'dist',
  },
});
```

**Step 3: Create AppContext**

Create `gateway/client/src/context.tsx`:

```tsx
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
```

**Step 4: Create useTitle hook**

Create `gateway/client/src/hooks/useTitle.ts`:

```typescript
import { useEffect } from 'react';
import { useAppContext } from '../context.tsx';

export function useTitle(page: string) {
  const { identity } = useAppContext();

  useEffect(() => {
    const name = identity?.nickname;
    document.title = name ? `${page} — ${name} — IDK-Net` : `${page} — IDK-Net`;
  }, [identity, page]);
}
```

**Step 5: Create router**

Create `gateway/client/src/router.tsx`:

```tsx
import { createRouter, createRoute, createRootRoute } from '@tanstack/react-router';
import { App } from './App.tsx';
import { Dashboard } from './pages/Dashboard.tsx';
import { Settings } from './pages/Settings.tsx';
import { Login } from './pages/Login.tsx';
import { Setup } from './pages/Setup.tsx';

const rootRoute = createRootRoute({
  component: App,
});

const dashboardRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: Dashboard,
});

const settingsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/settings',
  component: Settings,
});

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: Login,
});

const setupRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/setup',
  component: Setup,
});

const routeTree = rootRoute.addChildren([
  dashboardRoute,
  settingsRoute,
  loginRoute,
  setupRoute,
]);

export const router = createRouter({
  routeTree,
  basepath: '/admin',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
```

**Step 6: Update main.tsx**

Rewrite `gateway/client/src/main.tsx`:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { AppProvider } from './context.tsx';
import { router } from './router.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppProvider>
      <RouterProvider router={router} />
    </AppProvider>
  </StrictMode>,
);
```

**Step 7: Rewrite App.tsx as root layout**

Replace `gateway/client/src/App.tsx` entirely. It becomes the root layout:

```tsx
import { Outlet, Link, useNavigate } from '@tanstack/react-router';
import { useEffect } from 'react';
import { useAppContext } from './context.tsx';

export function App() {
  const { auth, identity, checkAuth } = useAppContext();
  const navigate = useNavigate();

  useEffect(() => {
    if (!auth) return;

    if (!auth.setup) {
      navigate({ to: '/setup' });
    } else if (!auth.loggedIn) {
      navigate({ to: '/login' });
    }
  }, [auth, navigate]);

  if (!auth) {
    return <main><p>Loading...</p></main>;
  }

  async function handleLogout() {
    await fetch('/auth/logout', { method: 'POST' });
    await checkAuth();
  }

  return (
    <div>
      {auth.loggedIn && (
        <header>
          <h1>{identity?.nickname ?? 'IDK-Net'}</h1>
          <nav>
            <Link to="/">Dashboard</Link>
            <Link to="/settings">Settings</Link>
            <a href="/guestbook/">Guestbook</a>
            <button onClick={handleLogout}>Log Out</button>
          </nav>
        </header>
      )}
      <main>
        <Outlet />
      </main>
    </div>
  );
}
```

**Step 8: Update page components**

**Dashboard.tsx** — Remove props and callbacks. Nav is now in root layout:

```tsx
import { useTitle } from '../hooks/useTitle.ts';

export function Dashboard() {
  useTitle('Dashboard');

  return (
    <>
      <h2>Dashboard</h2>
      <p>Your personal internet, running at home.</p>
    </>
  );
}
```

**Login.tsx** — Remove callback prop, use context and navigate:

```tsx
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useAppContext } from '../context.tsx';
import { useTitle } from '../hooks/useTitle.ts';

export function Login() {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const { checkAuth } = useAppContext();
  const navigate = useNavigate();

  useTitle('Log In');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    const response = await fetch('/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });

    if (!response.ok) {
      setError('Invalid password');
      return;
    }

    await checkAuth();
    navigate({ to: '/' });
  }

  return (
    <>
      <h1>IDK-Net</h1>
      <p>Log in to your personal internet.</p>
      <form onSubmit={handleSubmit}>
        <div>
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <button type="submit">Log In</button>
      </form>
    </>
  );
}
```

**Setup.tsx** — Remove callback prop, use context and navigate:

```tsx
import { useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useAppContext } from '../context.tsx';
import { useTitle } from '../hooks/useTitle.ts';

export function Setup() {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const { checkAuth } = useAppContext();
  const navigate = useNavigate();

  useTitle('Setup');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (password !== confirm) {
      setError('Passwords do not match');
      return;
    }

    if (password.length < 8) {
      setError('Password must be at least 8 characters');
      return;
    }

    const response = await fetch('/auth/setup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });

    if (!response.ok) {
      setError('Setup failed');
      return;
    }

    await checkAuth();
    navigate({ to: '/' });
  }

  return (
    <>
      <h1>IDK-Net Setup</h1>
      <p>Create your owner password to get started.</p>
      <form onSubmit={handleSubmit}>
        <div>
          <label htmlFor="password">Password</label>
          <input
            id="password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            minLength={8}
          />
        </div>
        <div>
          <label htmlFor="confirm">Confirm Password</label>
          <input
            id="confirm"
            type="password"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            required
            minLength={8}
          />
        </div>
        {error && <p role="alert">{error}</p>}
        <button type="submit">Create Password</button>
      </form>
    </>
  );
}
```

**Settings.tsx** — Remove `onBack` and `onLogout` props. Replace back button with Link. Use `useTitle`. Keep all existing Settings functionality (identity management, peer management, QR codes). Only change the interface — remove callback props, add `useTitle('Settings')`, remove the back/logout buttons (now in root layout nav):

- Remove the `SettingsProps` interface and the `{ onBack, onLogout }` destructuring
- Remove the logout button and back button (these are now in the root layout's nav)
- Add `useTitle('Settings')` at the top of the component
- Keep all other functionality (identity fetch, peer management, QR code) exactly as-is

**Step 9: TypeScript check**

Run: `cd gateway/client && npx tsc --noEmit`
Expected: No type errors

**Step 10: Build check**

Run: `cd gateway/client && npm run build`
Expected: Build succeeds, output in `dist/` with assets prefixed `/admin/`

**Step 11: Run gateway server tests**

Run: `cd gateway/server && npx vitest run`
Expected: All tests PASS

**Step 12: Commit**

```bash
git add gateway/client/
git commit -m "feat: add TanStack Router to gateway client with identity title display"
```

---

### Task 3: Guestbook Server — SPA Fallback

Add SPA fallback so the guestbook client's routes work on refresh.

**Files:**
- Modify: `services/guestbook/server/src/app.ts:22-37` (add SPA fallback)
- Modify: `services/guestbook/server/src/app.test.ts` (add SPA fallback test)

**Step 1: Write failing test**

In `services/guestbook/server/src/app.test.ts`, add:

```typescript
test('GET /unknown-path serves index.html (SPA fallback)', async () => {
  const app = buildApp({
    jwtSecret: JWT_SECRET,
    staticDir,
    guestbookDb: createMockDb(),
  });

  const response = await app.inject({ method: 'GET', url: '/some/client/route' });

  await app.close();
  expect(response.statusCode).toBe(200);
  expect(response.body).toContain('Guestbook');
});
```

**Step 2: Run test to verify it fails**

Run: `cd services/guestbook/server && npx vitest run src/app.test.ts`
Expected: FAIL — unmatched path returns 404

**Step 3: Implement SPA fallback**

In `services/guestbook/server/src/app.ts`, add after the `apiRoutes` registration:

```typescript
// SPA fallback: serve index.html for client-side routes
app.setNotFoundHandler(async (request, reply) => {
  if (request.method === 'GET') {
    return reply.sendFile('index.html', options.staticDir);
  }

  return reply.status(404).send({ error: 'Not found' });
});
```

The `request.method === 'GET'` guard ensures only GET requests get the SPA fallback — POST/PUT/DELETE to unknown paths still 404.

**Step 4: Run tests to verify they pass**

Run: `cd services/guestbook/server && npx vitest run`
Expected: All tests PASS (existing + new)

**Step 5: Commit**

```bash
git add services/guestbook/server/src/app.ts services/guestbook/server/src/app.test.ts
git commit -m "feat: add SPA fallback to guestbook server"
```

---

### Task 4: Guestbook Client — TanStack Router + Identity Display

Add TanStack Router with a single route. Add identity fetch and dynamic title.

**Files:**
- Modify: `services/guestbook/client/package.json` (add @tanstack/react-router)
- Create: `services/guestbook/client/src/router.tsx` (route definitions)
- Create: `services/guestbook/client/src/RootLayout.tsx` (layout with identity + title)
- Modify: `services/guestbook/client/src/main.tsx` (use RouterProvider)
- Modify: `services/guestbook/client/src/App.tsx` (becomes route component, no structural changes)

**Step 1: Install TanStack Router**

Run: `cd services/guestbook/client && npm install @tanstack/react-router`

**Step 2: Create RootLayout**

Create `services/guestbook/client/src/RootLayout.tsx`:

```tsx
import { Outlet } from '@tanstack/react-router';
import { useState, useEffect } from 'react';

interface Identity {
  nickname: string;
  publicKey: string;
}

export function RootLayout() {
  const [identity, setIdentity] = useState<Identity | null>(null);

  useEffect(() => {
    fetch('/identity')
      .then((res) => res.json())
      .then(setIdentity)
      .catch(() => {
        // Identity fetch is best-effort
      });
  }, []);

  useEffect(() => {
    const name = identity?.nickname;
    document.title = name
      ? `Guestbook — ${name} — IDK-Net`
      : 'Guestbook — IDK-Net';
  }, [identity]);

  return (
    <div>
      <header>
        <h1>
          {identity?.nickname ? `${identity.nickname}'s Guestbook` : 'Guestbook'}
        </h1>
      </header>
      <Outlet />
    </div>
  );
}
```

Note: The guestbook is served through the gateway proxy at `/guestbook/`, but the gateway's API endpoints (`/identity`) are at the root origin. Since both are on the same host, `fetch('/identity')` works without CORS issues. The identity endpoint requires auth (JWT cookie), which the browser sends automatically.

**Step 3: Create router**

Create `services/guestbook/client/src/router.tsx`:

```tsx
import { createRouter, createRoute, createRootRoute } from '@tanstack/react-router';
import { RootLayout } from './RootLayout.tsx';
import { App } from './App.tsx';

const rootRoute = createRootRoute({
  component: RootLayout,
});

const indexRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: App,
});

const routeTree = rootRoute.addChildren([indexRoute]);

export const router = createRouter({
  routeTree,
  basepath: '/guestbook',
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
```

**Step 4: Update main.tsx**

Rewrite `services/guestbook/client/src/main.tsx`:

```tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router.tsx';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RouterProvider router={router} />
  </StrictMode>,
);
```

**Step 5: Update App.tsx**

The existing `App.tsx` becomes a route component rendered inside `RootLayout`. Key changes:
- Remove the static `<h1>Guestbook</h1>` heading (now in RootLayout)
- Keep all existing functionality (entries list, form, peer selection, error handling)
- The component structure stays the same — it's just rendered inside an `<Outlet />` now

The `API_BASE` pattern (`import.meta.env.BASE_URL`) should continue to work for API calls to `/guestbook/entries`.

**Step 6: TypeScript check**

Run: `cd services/guestbook/client && npx tsc --noEmit`
Expected: No type errors

**Step 7: Build check**

Run: `cd services/guestbook/client && npm run build`
Expected: Build succeeds

**Step 8: Commit**

```bash
git add services/guestbook/client/
git commit -m "feat: add TanStack Router to guestbook client with identity title display"
```

---

### Task 5: Docker Build Verification

Rebuild Docker stacks and verify everything works end-to-end.

**Step 1: Rebuild Node A**

Run:
```bash
cd /path/to/wt-v2-architecture
docker compose build --no-cache
docker compose up -d --force-recreate
```

**Step 2: Verify gateway admin routing**

- Open `http://localhost:8082/` → should redirect to `/admin/`
- Complete setup/login flow
- Navigate to Settings → URL should be `/admin/settings`
- Refresh the page → should stay on Settings (SPA fallback working)
- Click Dashboard → URL should be `/admin/`
- Check page title shows node nickname

**Step 3: Verify guestbook**

- Click Guestbook link → should go to `/guestbook/`
- Check page title shows node nickname
- Refresh → should stay on guestbook page
- Post an entry → should work as before

**Step 4: Verify API routes still work**

- `GET /auth/status` → returns JSON
- `GET /identity` (with auth) → returns identity
- `GET /guestbook/entries` (with auth) → returns entries

**Step 5: Commit any fixes**

If any issues are found, fix and commit.
