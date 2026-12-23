import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import axios from "axios";
import { api } from "../api/api";

type AuthUser = {
  id: string;
  email: string;
  /** Admins can create invite links for new accounts. */
  isAdmin: boolean;
};

/** Requests whose 401 means "wrong details", not "your session has ended". */
const SESSION_CHECK_EXEMPT = ["/auth/login", "/auth/register", "/auth/check-invite"];

type AuthStatus =
  | "loading"
  | "authenticated"
  | "unauthenticated"
  | "error";

type AuthContextValue = {
  user: AuthUser | null;
  status: AuthStatus;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
};

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>("loading");

  const refreshUser = useCallback(async () => {
    setStatus("loading");

    try {
      const response = await api.get<AuthUser>("/auth/me");
      setUser(response.data);
      setStatus("authenticated");
    } catch (error) {
      setUser(null);

      if (axios.isAxiosError(error) && error.response?.status === 401) {
        setStatus("unauthenticated");
      } else {
        setStatus("error");
      }
    }
  }, []);

  const logout = useCallback(async () => {
    // Clear the local session even if the request fails, so the user is never stuck signed in here.
    try {
      await api.post("/auth/logout");
    } finally {
      setUser(null);
      setStatus("unauthenticated");
    }
  }, []);

  useEffect(() => {
    void refreshUser();
  }, [refreshUser]);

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

export function useAuth() {
  const context = useContext(AuthContext);

  if (context === null) {
    throw new Error("useAuth must be used inside an AuthProvider");
  }

  return context;
}