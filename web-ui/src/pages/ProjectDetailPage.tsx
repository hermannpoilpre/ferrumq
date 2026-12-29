import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  projectDetailErrorMessage,
  projectScansErrorMessage,
} from "../api/errors";
import type {
  ProjectDetail,
  ProjectResponse,
  QualityGate,
  ScanSummary,
} from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { DeleteProjectPanel } from "../components/DeleteProjectPanel";
import { ProjectSettingsPanel } from "../components/ProjectSettingsPanel";
import { GateStatus, ScanMetrics } from "../components/ScanMetrics";
import { formatDateTime, shortCommit } from "../lib/format";

const PAGE_SIZE = 20;

type ProjectState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "error"; message: string }
  | { status: "success"; project: ProjectDetail; gates: QualityGate[] };

type ScansState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; scans: ScanSummary[]; hasMore: boolean };

interface ScanFilters {
  branch: string;
  pullRequestId: string;
}

const EMPTY_FILTERS: ScanFilters = { branch: "", pullRequestId: "" };

const fieldClass =
  "mt-2 block w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 outline-none transition-colors placeholder:text-slate-500 focus:border-amber-400 focus:ring-2 focus:ring-amber-400/20";

const primaryButtonClass =
  "inline-flex items-center justify-center rounded-lg bg-amber-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-300 disabled:cursor-wait disabled:opacity-70";

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200 disabled:cursor-wait disabled:opacity-60";

function BackToProjects() {
  return (
    <Link
      to="/projects"
      className="inline-flex items-center gap-2 text-sm font-medium text-slate-300 transition-colors hover:text-amber-200"
    >
      <span aria-hidden="true">←</span>
      Retour aux projets
    </Link>
  );
}

export function ProjectDetailPage() {
  const { slug } = useParams();
  const { api, logout } = useAuth();
  const idPrefix = useId();
  const [state, setState] = useState<ProjectState>({ status: "loading" });
  const [scansState, setScansState] = useState<ScansState>({
    status: "loading",
  });
  const [reloadKey, setReloadKey] = useState(0);
  const [branchInput, setBranchInput] = useState("");
  const [pullRequestInput, setPullRequestInput] = useState("");
  const [filters, setFilters] = useState<ScanFilters>(EMPTY_FILTERS);
  const [loadingMore, setLoadingMore] = useState(false);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const scanRequestId = useRef(0);

  useEffect(() => {
    let cancelled = false;
    const requestId = ++scanRequestId.current;

    setState({ status: "loading" });
    setScansState({ status: "loading" });
    setBranchInput("");
    setPullRequestInput("");
    setFilters(EMPTY_FILTERS);
    setLoadingMore(false);
    setLoadMoreError(null);

    if (!slug) {
      setState({ status: "notFound" });
      return;
    }

    Promise.all([
      api.getProject(slug, { limit: PAGE_SIZE, offset: 0 }),
      api.listQualityGates(),
    ]).then(
      ([project, gates]) => {
        if (cancelled) {
          return;
        }
        setState({ status: "success", project, gates });
        if (requestId === scanRequestId.current) {
          setScansState({
            status: "success",
            scans: project.scans,
            hasMore: project.scans.length === PAGE_SIZE,
          });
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

  function loadScans(nextFilters: ScanFilters) {
    if (!slug) {
      return;
    }
    const requestId = ++scanRequestId.current;
    setFilters(nextFilters);
    setScansState({ status: "loading" });
    setLoadingMore(false);
    setLoadMoreError(null);

    api.getProject(slug, {
      branch: nextFilters.branch || undefined,
      pullRequestId: nextFilters.pullRequestId || undefined,
      limit: PAGE_SIZE,
      offset: 0,
    }).then(
      (project) => {
        if (requestId !== scanRequestId.current) {
          return;
        }
        setScansState({
          status: "success",
          scans: project.scans,
          hasMore: project.scans.length === PAGE_SIZE,
        });
      },
      (error: unknown) => {
        if (requestId !== scanRequestId.current) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          logout();
          return;
        }
        setScansState({
          status: "error",
          message: projectScansErrorMessage(error),
        });
      },
    );
  }

  function handleFilterSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    loadScans({
      branch: branchInput.trim(),
      pullRequestId: pullRequestInput.trim(),
    });
  }

  function handleFilterReset() {
    setBranchInput("");
    setPullRequestInput("");
    loadScans(EMPTY_FILTERS);
  }

  function handleLoadMore() {
    if (
      !slug ||
      scansState.status !== "success" ||
      !scansState.hasMore ||
      loadingMore
    ) {
      return;
    }
    const requestId = scanRequestId.current;
    const offset = scansState.scans.length;
    setLoadingMore(true);
    setLoadMoreError(null);

    api.getProject(slug, {
      branch: filters.branch || undefined,
      pullRequestId: filters.pullRequestId || undefined,
      limit: PAGE_SIZE,
      offset,
    }).then(
      (project) => {
        if (requestId !== scanRequestId.current) {
          return;
        }
        setScansState((current) =>
          current.status === "success"
            ? {
                status: "success",
                scans: [...current.scans, ...project.scans],
                hasMore: project.scans.length === PAGE_SIZE,
              }
            : current,
        );
      },
      (error: unknown) => {
        if (requestId !== scanRequestId.current) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          logout();
          return;
        }
        setLoadMoreError(projectScansErrorMessage(error));
      },
    ).finally(() => {
      if (requestId === scanRequestId.current) {
        setLoadingMore(false);
      }
    });
  }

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
      <section aria-label="Détail du projet" className="space-y-6">
        <BackToProjects />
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
        <BackToProjects />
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
        <BackToProjects />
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
  const gate = gates.find((candidate) =>
    project.qualityGateId
      ? candidate.id === project.qualityGateId
      : candidate.isDefault,
  );
  const gateLabel = gate?.name ?? "Quality Gate par défaut";
  const hasActiveFilters =
    filters.branch !== "" || filters.pullRequestId !== "";
  const scanCountLabel =
    scansState.status === "success"
      ? scansState.scans.length === 0
        ? "Aucun scan"
        : scansState.scans.length === 1
          ? "1 scan"
          : scansState.scans.length + " scans"
      : null;
  const projectHref = "/projects/" + encodeURIComponent(project.slug);

  return (
    <section aria-labelledby="project-detail-title" className="space-y-6">
      <BackToProjects />

      <header className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            Détail du projet
          </p>
          <h1
            id="project-detail-title"
            className="mt-2 break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl"
          >
            {project.name}
          </h1>
        </div>
        <dl className="grid gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Slug
            </dt>
            <dd className="mt-1 break-all font-mono text-sm text-slate-100">
              {project.slug}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Branche par défaut
            </dt>
            <dd className="mt-1 break-all font-mono text-sm text-slate-100">
              {project.defaultBranch}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Chemin SCM
            </dt>
            <dd className="mt-1 break-all text-sm text-slate-100">
              {project.scmProjectPath ?? "Non configuré"}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
              Quality Gate
            </dt>
            <dd className="mt-1 break-words text-sm text-slate-100">
              {gateLabel}
            </dd>
          </div>
        </dl>
      </header>

      <section
        aria-labelledby="scan-history-title"
        className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:p-6"
      >
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            Analyses
          </p>
          <h2
            id="scan-history-title"
            className="mt-2 text-xl font-semibold tracking-tight text-white"
          >
            Historique des scans
          </h2>
        </div>

        <form
          onSubmit={handleFilterSubmit}
          noValidate
          aria-label="Filtrer les scans"
          className="mt-5 grid items-end gap-4 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]"
        >
          <div>
            <label
              htmlFor={idPrefix + "-filter-branch"}
              className="block text-sm font-medium text-slate-200"
            >
              Branche
            </label>
            <input
              id={idPrefix + "-filter-branch"}
              name="branch"
              type="text"
              value={branchInput}
              onChange={(event) => setBranchInput(event.target.value)}
              placeholder="main"
              className={fieldClass}
            />
          </div>
          <div>
            <label
              htmlFor={idPrefix + "-filter-pr"}
              className="block text-sm font-medium text-slate-200"
            >
              Pull request
            </label>
            <input
              id={idPrefix + "-filter-pr"}
              name="pullRequestId"
              type="text"
              inputMode="numeric"
              value={pullRequestInput}
              onChange={(event) => setPullRequestInput(event.target.value)}
              placeholder="42"
              className={fieldClass}
            />
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className={primaryButtonClass}>
              Filtrer
            </button>
            {hasActiveFilters ? (
              <button
                type="button"
                onClick={handleFilterReset}
                className={secondaryButtonClass}
              >
                Réinitialiser
              </button>
            ) : null}
          </div>
        </form>

        <div className="mt-6">
          {scansState.status === "loading" ? (
            <div
              role="status"
              aria-label="Chargement des scans"
              className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/60 p-5 text-sm text-slate-300"
            >
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-amber-300"
              />
              <span>Chargement des scans…</span>
            </div>
          ) : null}

          {scansState.status === "error" ? (
            <div
              role="alert"
              className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-5"
            >
              <p className="text-sm text-rose-100">{scansState.message}</p>
              <button
                type="button"
                onClick={() => loadScans(filters)}
                className="mt-4 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-4 py-2 text-sm font-medium text-rose-100 transition-colors hover:bg-rose-500/20"
              >
                Réessayer
              </button>
            </div>
          ) : null}

          {scansState.status === "success" ? (
            <>
              <p className="text-sm text-slate-400" aria-live="polite">
                {scanCountLabel}
              </p>

              {scansState.scans.length === 0 ? (
                <div className="mt-4 rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-6 text-center">
                  <p className="text-sm text-slate-300">
                    {hasActiveFilters
                      ? "Aucun scan ne correspond aux filtres."
                      : "Aucun scan n’a encore été ingéré pour ce projet."}
                  </p>
                </div>
              ) : (
                <ul aria-label="Historique des scans" className="mt-4 space-y-4">
                  {scansState.scans.map((scan) => (
                    <li key={scan.id}>
                      <article
                        aria-label={
                          "Scan " +
                          shortCommit(scan.commitSha) +
                          " sur " +
                          scan.branch
                        }
                        className="rounded-xl border border-slate-800 bg-slate-950/60 p-4"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0">
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-200">
                              <span className="font-medium">{scan.branch}</span>
                              <span
                                aria-hidden="true"
                                className="text-slate-600"
                              >
                                ·
                              </span>
                              <code
                                title={scan.commitSha}
                                className="font-mono text-xs text-slate-300"
                              >
                                {shortCommit(scan.commitSha)}
                              </code>
                              {scan.pullRequestId ? (
                                <>
                                  <span
                                    aria-hidden="true"
                                    className="text-slate-600"
                                  >
                                    ·
                                  </span>
                                  <span>PR {scan.pullRequestId}</span>
                                </>
                              ) : null}
                            </p>
                            <p className="mt-1 text-xs text-slate-400">
                              <time dateTime={scan.createdAt}>
                                {formatDateTime(scan.createdAt)}
                              </time>
                            </p>
                          </div>
                          <GateStatus status={scan.status} />
                        </div>

                        <ScanMetrics scan={scan} className="mt-4" />

                        <div className="mt-4">
                          <Link
                            to={
                              projectHref +
                              "/scans/" +
                              encodeURIComponent(scan.id)
                            }
                            className="inline-flex text-sm font-medium text-amber-300 transition-colors hover:text-amber-200"
                          >
                            Voir le scan
                          </Link>
                        </div>
                      </article>
                    </li>
                  ))}
                </ul>
              )}

              {loadMoreError ? (
                <div
                  role="alert"
                  className="mt-4 rounded-xl border border-rose-500/40 bg-rose-500/10 p-5"
                >
                  <p className="text-sm text-rose-100">{loadMoreError}</p>
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    className="mt-4 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-4 py-2 text-sm font-medium text-rose-100 transition-colors hover:bg-rose-500/20"
                  >
                    Réessayer
                  </button>
                </div>
              ) : null}

              {scansState.hasMore ? (
                <div className="mt-5 flex justify-center">
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                    className={secondaryButtonClass}
                  >
                    {loadingMore ? "Chargement…" : "Charger plus"}
                  </button>
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      </section>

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
