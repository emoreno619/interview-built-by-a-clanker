import {
  createContext,
  useContext,
  useState,
  useRef,
  useCallback,
  useEffect,
  type ReactNode,
} from "react";
import { useQuery } from "@tanstack/react-query";
import type { User, AuthResponse } from "@acme/shared";
import { api, sessionExpiredEvent } from "./api";
import { queryClient } from "./queryClient";

interface AuthContextType {
  user: User | null;
  token: string | null;
  isLoading: boolean;
  restoreFailed: boolean;
  retrySession: () => void;
  login: (response: AuthResponse) => void;
  logout: () => void;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const generation = useRef(0);
  const [session, setSession] = useState(() => ({
    token: localStorage.getItem("auth_token"),
    generation: generation.current,
  }));
  const profile = useQuery({
    queryKey: ["session", session.generation],
    queryFn: () => api.get<User>("/auth/me"),
    enabled: !!session.token,
    staleTime: Infinity,
  });

  const switchSession = useCallback((token: string | null, user?: User) => {
    // A generation keeps credentials out of query keys and separates in-flight profile reads.
    const next = ++generation.current;
    for (const key of ["session", "cart", "favorites", "orders"]) {
      queryClient.removeQueries({ queryKey: [key] });
    }
    if (user) queryClient.setQueryData(["session", next], user);
    setSession({ token, generation: next });
  }, []);

  const logout = useCallback(() => {
    localStorage.removeItem("auth_token");
    switchSession(null);
  }, [switchSession]);

  useEffect(() => {
    const syncToken = (event: StorageEvent) => {
      if (event.storageArea !== localStorage || (event.key !== "auth_token" && event.key !== null)) return;
      const current = localStorage.getItem("auth_token");
      if (current !== session.token) switchSession(current);
    };
    window.addEventListener("storage", syncToken);
    window.addEventListener(sessionExpiredEvent, logout);
    return () => {
      window.removeEventListener("storage", syncToken);
      window.removeEventListener(sessionExpiredEvent, logout);
    };
  }, [session.token, switchSession, logout]);

  const login = useCallback((response: AuthResponse) => {
    localStorage.setItem("auth_token", response.token);
    switchSession(response.token, response.user);
  }, [switchSession]);

  return (
    <AuthContext.Provider value={{
      user: session.token ? profile.data ?? null : null,
      token: session.token,
      isLoading: !!session.token && profile.isPending,
      restoreFailed: !!session.token && profile.isError && !profile.data,
      retrySession: profile.refetch,
      login,
      logout,
    }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
