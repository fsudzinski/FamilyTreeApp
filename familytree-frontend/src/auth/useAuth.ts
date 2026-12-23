import { createContext, useContext } from "react";

export type AuthUser = {
  id: string;
  email: string;
  /** Admins can create invite links for new accounts. */
  isAdmin: boolean;
};

export type AuthStatus =
  | "loading"
  | "authenticated"
  | "unauthenticated"
  | "error";

export type AuthContextValue = {
  user: AuthUser | null;
  status: AuthStatus;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
};

// Kept apart from AuthProvider so that file only exports a component (needed for fast refresh).
export const AuthContext = createContext<AuthContextValue | null>(null);

export function useAuth() {
  const context = useContext(AuthContext);

  if (context === null) {
    throw new Error("useAuth must be used inside an AuthProvider");
  }

  return context;
}
