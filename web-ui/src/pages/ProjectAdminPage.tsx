import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { projectDetailErrorMessage } from "../api/errors";
import type { ProjectDetail, ProjectResponse, QualityGate } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { DeleteProjectPanel } from "../components/DeleteProjectPanel";
import { ProjectSettingsPanel } from "../components/ProjectSettingsPanel";

type AdminState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "error"; message: string }
  | { status: "success"; project: ProjectDetail; gates: QualityGate[] };

export function ProjectAdminPage() {
  const { slug } = useParams();
  const { api, logout } = useAuth();
  const [state, setState] = useState<AdminState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });

    if (!slug) {
      setState({ status: "notFound" });
      return;
    }

    Promise.all([
      api.getProject(slug, { limit: 1, offset: 0 }),
      api.listQualityGates(),
    ]).then(
      ([project, gates]) => {
        if (!cancelled) {
          setState({ status: "success", project, gates });
        }
      },
      (error: unknown) => {
        if (cancelled) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          logout();
          return;
        }
        if (error instanceof ApiError && error.status === 404) {
          setState({ status: "notFound" });
          return;
        }
        setState({
          status: "error",
          message: projectDetailErrorMessage(error),
        });
      },
    );

    return () => {
      cancelled = true;
    };
  }, [api, logout, reloadKey, slug]);

  const backHref = slug
    ? "/projects/" + encodeURIComponent(slug)
    : "/projects";
  const backLabel = slug ? "Retour au projet" : "Retour aux projets";

  function handleProjectUpdated(updated: ProjectResponse) {
    setState((current) =>
      current.status === "success"
        ? { ...current, project: { ...current.project, ...updated } }
        : current,
    );
  }

  function retryProject() {
    setReloadKey((key) => key + 1);
  }

  if (state.status === "loading") {
    return (
      <section aria-label="Administration du projet" className="space-y-6">
        <Link
          to={backHref}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-300 transition-colors hover:text-amber-200"
        >
          <span aria-hidden="true">←</span>
          {backLabel}
        </Link>
        <div
          role="status"
          aria-label="Chargement du projet"
          className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-300"
        >
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-amber-300"
          />
          <span>Chargement du projet…</span>
        </div>
      </section>
    );
  }

  if (state.status === "notFound") {
    return (
      <section className="space-y-6">
        <Link
          to={backHref}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-300 transition-colors hover:text-amber-200"
        >
          <span aria-hidden="true">←</span>
          {backLabel}
        </Link>
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center shadow-xl shadow-black/10">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            Erreur 404
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Projet introuvable
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-slate-400">
            Le projet demandé n’existe pas ou a été supprimé.
          </p>
        </div>
      </section>
    );
  }

  if (state.status === "error") {
    return (
      <section className="space-y-6">
        <Link
          to={backHref}
          className="inline-flex items-center gap-2 text-sm font-medium text-slate-300 transition-colors hover:text-amber-200"
        >
          <span aria-hidden="true">←</span>
          {backLabel}
        </Link>
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-5 sm:p-6"
        >
          <p className="text-sm text-rose-100">{state.message}</p>
          <button
            type="button"
            onClick={retryProject}
            className="mt-4 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-4 py-2 text-sm font-medium text-rose-100 transition-colors hover:bg-rose-500/20"
          >
            Réessayer
          </button>
        </div>
      </section>
    );
  }

  const { project, gates } = state;

  return (
    <section
      aria-labelledby="project-admin-title"
      className="space-y-6"
    >
      <Link
        to={backHref}
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-300 transition-colors hover:text-amber-200"
      >
        <span aria-hidden="true">←</span>
        {backLabel}
      </Link>

      <header>
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
          Administration
        </p>
        <h1
          id="project-admin-title"
          className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl"
        >
          Administration du projet
        </h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-400">
          Gérez les paramètres et les actions sensibles du projet{" "}
          <span className="font-medium text-slate-200">{project.name}</span>.
        </p>
      </header>

      <ProjectSettingsPanel
        key={project.id}
        project={project}
        gates={gates}
        onUpdated={handleProjectUpdated}
      />

      <DeleteProjectPanel slug={project.slug} />
    </section>
  );
}
