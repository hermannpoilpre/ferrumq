import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from "react";
import type { ReactNode } from "react";
import { ApiError, FerrumqApi } from "../api/client";
import {
  clearSessionAuthorization,
  encodeBasicAuthorization,
  readSessionAuthorization,
  storeSessionAuthorization,
} from "./basic";

interface AuthContextValue {
  isAuthenticated: boolean;
  api: FerrumqApi;
  login: (username: string, password: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: ReactNode;
}

export function AuthProvider({ children }: AuthProviderProps) {
  const [authorization, setAuthorization] = useState<string | null>(() =>
    readSessionAuthorization(),
  );

  const api = useMemo(
    () => new FerrumqApi({ authorization }),
    [authorization],
  );

  const logout = useCallback(() => {
    clearSessionAuthorization();
    setAuthorization(null);
  }, []);

  const login = useCallback(async (username: string, password: string) => {
    const candidateAuthorization = encodeBasicAuthorization(username, password);
    const candidateApi = new FerrumqApi({
      authorization: candidateAuthorization,
    });
    try {
      await candidateApi.listProjects();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        clearSessionAuthorization();
        setAuthorization(null);
      }
      throw error;
    }
    storeSessionAuthorization(candidateAuthorization);
    setAuthorization(candidateAuthorization);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      isAuthenticated: authorization !== null,
      api,
      login,
      logout,
    }),
    [api, authorization, login, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within AuthProvider");
  }
  return context;
}
