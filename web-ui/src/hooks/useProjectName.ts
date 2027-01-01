import { useEffect, useState } from "react";
import { ApiError } from "../api/client";
import { useAuth } from "../auth/AuthContext";

export function useProjectName(slug?: string): string | undefined {
  const { api, logout } = useAuth();
  const [name, setName] = useState<string | undefined>(undefined);

  useEffect(() => {
    let cancelled = false;
    setName(undefined);

    if (!slug) {
      return;
    }

    api.getProject(slug, { limit: 1, offset: 0 }).then(
      (project) => {
        if (!cancelled) {
          setName(project.name);
        }
      },
      (error: unknown) => {
        if (cancelled) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          logout();
        }
      },
    );

    return () => {
      cancelled = true;
    };
  }, [api, logout, slug]);

  return name;
}
