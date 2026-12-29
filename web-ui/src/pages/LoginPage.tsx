import { useState } from "react";
import type { FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";
import { loginErrorMessage } from "../api/errors";
import { useAuth } from "../auth/AuthContext";

const inputClass =
  "mt-2 block w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 outline-none transition-colors placeholder:text-slate-500 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20 disabled:cursor-not-allowed disabled:opacity-60";

function requestedPath(state: unknown): string {
  if (typeof state !== "object" || state === null || !("from" in state)) {
    return "/projects";
  }
  const from = (state as { from?: unknown }).from;
  if (typeof from !== "object" || from === null) {
    return "/projects";
  }
  const location = from as Record<string, unknown>;
  if (
    typeof location.pathname !== "string" ||
    !location.pathname.startsWith("/") ||
    location.pathname.startsWith("//") ||
    location.pathname === "/login"
  ) {
    return "/projects";
  }
  const search = typeof location.search === "string" ? location.search : "";
  const hash = typeof location.hash === "string" ? location.hash : "";
  return location.pathname + search + hash;
}

export function LoginPage() {
  const { isAuthenticated, login } = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const destination = requestedPath(location.state);

  if (isAuthenticated) {
    return <Navigate to={destination} replace />;
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!username.trim() || !password) {
      setError("Saisissez le nom d’utilisateur et le mot de passe.");
      return;
    }

    setError(null);
    setSubmitting(true);
    try {
      await login(username.trim(), password);
    } catch (loginError) {
      setError(loginErrorMessage(loginError));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4 py-10 text-slate-100">
      <main className="w-full max-w-md">
        <div className="mb-8 flex items-center justify-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-amber-400 text-sm font-black text-slate-950">
            FQ
          </span>
          <div>
            <p className="text-lg font-semibold tracking-tight text-white">
              FerrumQ
            </p>
            <p className="text-xs text-slate-400">
              Code quality and security
            </p>
          </div>
        </div>

        <section className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 shadow-2xl shadow-black/30 sm:p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            Administration locale
          </p>
          <h1 className="mt-3 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Connexion
          </h1>
          <p className="mt-3 text-sm leading-6 text-slate-400">
            Connectez-vous avec les identifiants administrateur configurés sur
            le serveur FerrumQ.
          </p>

          <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
            {error ? (
              <p
                id="login-error"
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
              >
                {error}
              </p>
            ) : null}

            <div>
              <label
                htmlFor="login-username"
                className="block text-sm font-medium text-slate-200"
              >
                Nom d’utilisateur
              </label>
              <input
                id="login-username"
                name="username"
                type="text"
                autoComplete="username"
                autoFocus
                required
                value={username}
                onChange={(event) => {
                  setUsername(event.target.value);
                  if (error) {
                    setError(null);
                  }
                }}
                disabled={submitting}
                aria-describedby={error ? "login-error" : undefined}
                className={inputClass}
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-sm font-medium text-slate-200"
              >
                Mot de passe
              </label>
              <input
                id="login-password"
                name="password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (error) {
                    setError(null);
                  }
                }}
                disabled={submitting}
                aria-describedby={error ? "login-error" : undefined}
                className={inputClass}
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="inline-flex w-full items-center justify-center rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-300 disabled:cursor-wait disabled:opacity-70"
            >
              {submitting ? "Connexion…" : "Se connecter"}
            </button>
          </form>

          <p className="mt-6 text-xs leading-5 text-slate-500">
            La session est conservée uniquement dans cet onglet et le mot de
            passe n’est jamais enregistré.
          </p>
        </section>
      </main>
    </div>
  );
}
