'use client';
import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { api, ApiError } from '@/lib/api';

const SessionContext = createContext(null);

/** Loads /auth/me; redirects to /login when there is no valid session. */
export function SessionProvider({ children }) {
  const router = useRouter();
  const pathname = usePathname();
  const [state, setState] = useState({ status: 'loading', user: null, memberships: [] });

  const refresh = useCallback(async () => {
    try {
      const { data } = await api('/auth/me');
      setState({ status: 'ready', ...data });
      return data;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      } else {
        setState((s) => ({ ...s, status: 'error', error: err.message }));
      }
      return null;
    }
  }, [router, pathname]);

  // Load once on mount; refresh() is also exposed for callers that change memberships.
  useEffect(() => { refresh(); }, []);

  if (state.status === 'loading') return <FullPageMessage>Loading…</FullPageMessage>;
  if (state.status === 'error') return <FullPageMessage>Could not reach the API: {state.error}</FullPageMessage>;
  return <SessionContext.Provider value={{ ...state, refresh }}>{children}</SessionContext.Provider>;
}

export const useSession = () => useContext(SessionContext);

export function FullPageMessage({ children }) {
  return <div className="flex min-h-screen items-center justify-center text-sm text-muted-foreground">{children}</div>;
}
