import { useCallback, useEffect, useState, type ReactNode } from "react";
import axios from "axios";
import { api } from "../api/api";
import { AuthContext, type AuthStatus, type AuthUser } from "./useAuth";

/** Requests whose 401 means "wrong details", not "your session has ended". */
const SESSION_CHECK_EXEMPT = ["/auth/login", "/auth/register", "/auth/check-invite"];

type Session = { user: AuthUser | null; status: AuthStatus };

/** Asks the API who is signed in. Only reads: the caller decides when to update state. */
async function fetchSession(): Promise<Session> {
  try {
    const response = await api.get<AuthUser>("/auth/me");
    return { user: response.data, status: "authenticated" };
  } catch (error) {
    const signedOut = axios.isAxiosError(error) && error.response?.status === 401;
    return { user: null, status: signedOut ? "unauthenticated" : "error" };
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");

  const applySession = useCallback((session: Session) => {
    setUser(session.user);
    setStatus(session.status);
  }, []);

  const refreshUser = useCallback(async () => {
    setStatus("loading");
    applySession(await fetchSession());
  }, [applySession]);

  const logout = useCallback(async () => {
    // Clear the local session even if the request fails, so the user is never stuck signed in here.
    try {
      await api.post("/auth/logout");
    } finally {
      setUser(null);
      setStatus("unauthenticated");
    }
  }, []);

  // Check the session once at startup. Status starts as "loading", so nothing needs to be
  // set before the answer arrives.
  useEffect(() => {
    let active = true;
    void fetchSession().then((session) => {
      if (active) applySession(session);
    });
    return () => { active = false; };
  }, [applySession]);

  // When the session ends (expired or signed out in another tab), any API call answers 401.
  // Mark the user as signed out, so the protected pages send them to the login page.
  useEffect(() => {
    const interceptor = api.interceptors.response.use(undefined, (error: unknown) => {
      if (
        axios.isAxiosError(error)
        && error.response?.status === 401
        && !SESSION_CHECK_EXEMPT.some((url) => error.config?.url?.startsWith(url))
      ) {
        setUser(null);
        setStatus("unauthenticated");
      }
      return Promise.reject(error);
    });
    return () => api.interceptors.response.eject(interceptor);
  }, []);

  return (
    <AuthContext.Provider value={{ user, status, refreshUser, logout }}>
      {children}
    </AuthContext.Provider>
  );
}
