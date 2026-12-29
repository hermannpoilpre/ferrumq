import { useId, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ApiError } from "../api/client";
import { deleteProjectErrorMessage } from "../api/errors";
import { useAuth } from "../auth/AuthContext";

const inputClass =
  "mt-2 block w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 outline-none transition-colors placeholder:text-slate-500 focus:border-rose-400 focus:ring-2 focus:ring-rose-400/20 disabled:cursor-not-allowed disabled:opacity-60";

export function DeleteProjectPanel({ slug }: { slug: string }) {
  const { api, logout } = useAuth();
  const navigate = useNavigate();
  const idPrefix = useId();
  const [confirming, setConfirming] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const canDelete = confirmation === slug && !deleting;

  async function handleDelete() {
    if (!canDelete) {
      return;
    }
    setError(null);
    setDeleting(true);
    try {
      await api.deleteProject(slug);
      navigate("/projects", { replace: true });
    } catch (deleteError) {
      if (deleteError instanceof ApiError && deleteError.status === 401) {
        logout();
        return;
      }
      setError(deleteProjectErrorMessage(deleteError));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section
      aria-labelledby={idPrefix + "-title"}
      className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-5 shadow-xl shadow-black/10 sm:p-6"
    >
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-rose-300">
        Zone sensible
      </p>
      <h2
        id={idPrefix + "-title"}
        className="mt-2 text-xl font-semibold tracking-tight text-white"
      >
        Supprimer le projet
      </h2>
      <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-300">
        Cette action supprime définitivement le projet, son historique de scans,
        ses issues et ses mesures de couverture. Elle est irréversible.
      </p>

      {error ? (
        <p
          role="alert"
          className="mt-5 rounded-lg border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
        >
          {error}
        </p>
      ) : null}

      {!confirming ? (
        <button
          type="button"
          onClick={() => {
            setError(null);
            setConfirming(true);
          }}
          className="mt-5 inline-flex items-center justify-center rounded-lg border border-rose-500/60 px-4 py-2.5 text-sm font-semibold text-rose-200 transition-colors hover:bg-rose-500/10"
        >
          Supprimer le projet
        </button>
      ) : (
        <div className="mt-5 space-y-4">
          <div>
            <label
              htmlFor={idPrefix + "-confirmation"}
              className="block text-sm font-medium text-slate-200"
            >
              Confirmation du slug
            </label>
            <p className="mt-1 text-xs leading-5 text-slate-400">
              Saisissez{" "}
              <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-slate-200">
                {slug}
              </code>{" "}
              pour confirmer la suppression.
            </p>
            <input
              id={idPrefix + "-confirmation"}
              name="confirmationSlug"
              type="text"
              value={confirmation}
              onChange={(event) => {
                setConfirmation(event.target.value);
                setError(null);
              }}
              disabled={deleting}
              autoComplete="off"
              spellCheck={false}
              className={inputClass}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleDelete}
              disabled={!canDelete}
              className="inline-flex items-center justify-center rounded-lg bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {deleting
                ? "Suppression en cours…"
                : "Supprimer définitivement"}
            </button>
            <button
              type="button"
              disabled={deleting}
              onClick={() => {
                setConfirming(false);
                setConfirmation("");
                setError(null);
              }}
              className="inline-flex items-center justify-center rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-slate-500 hover:text-white disabled:cursor-wait disabled:opacity-60"
            >
              Annuler
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
