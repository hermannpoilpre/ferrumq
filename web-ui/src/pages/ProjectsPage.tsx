import { useEffect, useId, useState } from "react";
import { Link } from "react-router-dom";
import { ApiError } from "../api/client";
import { projectsErrorMessage } from "../api/errors";
import type {
  IssueCounts,
  ProjectListItem,
  ScanSummary,
} from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { formatDateTime, formatPercent, shortCommit } from "../lib/format";

type ProjectsState =
  | { status: "loading" }
  | { status: "success"; projects: ProjectListItem[] }
  | { status: "error"; message: string };

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-md border border-slate-700 px-3 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200 disabled:cursor-wait disabled:opacity-60";

const secondaryLinkClass =
  "inline-flex items-center justify-center rounded-md border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200";

function lineCoverageDetail(
  covered: number | null,
  total: number | null,
): string | null {
  if (covered === null || total === null) {
    return null;
  }
  return covered + " / " + total + " lignes";
}

function LoadingState() {
  return (
    <div
      role="status"
      aria-label="Chargement des projets"
      className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-300"
    >
      <span
        aria-hidden="true"
        className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-amber-300"
      />
      <span>Chargement des projets…</span>
    </div>
  );
}

function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-5 sm:p-6"
    >
      <p className="text-sm text-rose-100">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-4 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-4 py-2 text-sm font-medium text-rose-100 transition-colors hover:bg-rose-500/20"
      >
        Réessayer
      </button>
    </div>
  );
}

function EmptyState() {
  return (
    <div className="rounded-xl border border-dashed border-slate-700 bg-slate-900/40 p-8 text-center">
      <h2 className="text-lg font-semibold text-white">Aucun projet</h2>
      <p className="mt-2 text-sm text-slate-300">
        Aucun projet analysé pour le moment.
      </p>
      <p className="mx-auto mt-2 max-w-xl text-sm leading-6 text-slate-400">
        Les projets apparaissent automatiquement après leur premier envoi via
        l’API d’ingestion.
      </p>
    </div>
  );
}

function GateStatus({ status }: { status: string | null }) {
  const normalized = status?.trim().toUpperCase() ?? null;
  const label = normalized || "Aucun scan";
  const tone =
    normalized === "PASS"
      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-200"
      : normalized === "FAIL"
        ? "border-rose-500/40 bg-rose-500/15 text-rose-200"
        : "border-slate-600 bg-slate-800 text-slate-300";

  return (
    <div className="flex shrink-0 items-center gap-2">
      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
        Quality Gate
      </span>
      <span
        className={
          "inline-flex items-center rounded-full border px-2.5 py-1 text-xs font-semibold " +
          tone
        }
      >
        {label}
      </span>
    </div>
  );
}

function Metric({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail?: string | null;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="rounded-lg border border-slate-800 bg-slate-900/70 p-3"
    >
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
        {label}
      </p>
      <p className="mt-1 text-lg font-semibold text-white">{value}</p>
      {detail ? (
        <p className="mt-1 text-xs text-slate-400">{detail}</p>
      ) : null}
    </div>
  );
}

function IssueMetric({
  label,
  counts,
  emptyLabel,
}: {
  label: string;
  counts: IssueCounts | null;
  emptyLabel?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="rounded-lg border border-slate-800 bg-slate-900/70 p-3"
    >
      <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
        {label}
      </p>
      {counts ? (
        <ul className="mt-2 space-y-1 text-xs">
          <li className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Erreurs</span>
            <span className="font-semibold text-rose-300">{counts.error}</span>
          </li>
          <li className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Avertissements</span>
            <span className="font-semibold text-amber-300">
              {counts.warning}
            </span>
          </li>
          <li className="flex items-center justify-between gap-2">
            <span className="text-slate-400">Notes</span>
            <span className="font-semibold text-sky-300">{counts.note}</span>
          </li>
        </ul>
      ) : (
        <p className="mt-2 text-sm text-slate-400">
          {emptyLabel ?? "Non applicable"}
        </p>
      )}
    </div>
  );
}

function LastScanSummary({
  lastScan,
  scanHref,
}: {
  lastScan: ScanSummary;
  scanHref: string;
}) {
  return (
    <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/60 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
            Dernier scan
          </p>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-200">
            <span className="font-medium">{lastScan.branch}</span>
            <span aria-hidden="true" className="text-slate-600">
              ·
            </span>
            <code
              title={lastScan.commitSha}
              className="font-mono text-xs text-slate-300"
            >
              {shortCommit(lastScan.commitSha)}
            </code>
            {lastScan.pullRequestId ? (
              <>
                <span aria-hidden="true" className="text-slate-600">
                  ·
                </span>
                <span>PR {lastScan.pullRequestId}</span>
              </>
            ) : null}
          </p>
          <p className="mt-1 text-xs text-slate-400">
            <time dateTime={lastScan.createdAt}>
              {formatDateTime(lastScan.createdAt)}
            </time>
          </p>
        </div>
        <Link to={scanHref} className={secondaryLinkClass}>
          Voir le dernier scan
        </Link>
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Metric
          label="Couverture globale"
          value={formatPercent(lastScan.coveragePercent)}
          detail={lineCoverageDetail(
            lastScan.coveredLines,
            lastScan.totalLines,
          )}
        />
        <Metric
          label="Nouveau code"
          value={
            lastScan.hasDiff
              ? formatPercent(lastScan.newCoveragePercent)
              : "Non applicable"
          }
          detail={
            lastScan.hasDiff
              ? lineCoverageDetail(
                  lastScan.newLinesCovered,
                  lastScan.newLinesTotal,
                )
              : null
          }
        />
        <IssueMetric label="Issues" counts={lastScan.issueCounts} />
        <IssueMetric
          label="Nouvelles issues"
          counts={lastScan.hasDiff ? lastScan.newIssueCounts : null}
          emptyLabel={
            lastScan.hasDiff ? "Aucune donnée" : "Non applicable"
          }
        />
      </div>
    </div>
  );
}

function ProjectCard({ project }: { project: ProjectListItem }) {
  const titleId = useId();
  const { lastScan } = project;
  const projectHref = "/projects/" + encodeURIComponent(project.slug);
  const scanHref = lastScan
    ? projectHref + "/scans/" + encodeURIComponent(lastScan.id)
    : null;

  return (
    <article
      aria-labelledby={titleId}
      className="h-full rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2
            id={titleId}
            className="break-words text-lg font-semibold tracking-tight text-white"
          >
            <Link
              to={projectHref}
              className="transition-colors hover:text-amber-300"
            >
              {project.name}
            </Link>
          </h2>
          <p className="mt-1 break-all text-sm text-slate-400">
            {project.slug}
          </p>
        </div>
        <GateStatus status={lastScan?.status ?? null} />
      </div>

      <dl className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-xs text-slate-400">
        <div className="flex min-w-0 items-center gap-2">
          <dt>Branche par défaut</dt>
          <dd className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-slate-200">
            {project.defaultBranch}
          </dd>
        </div>
        {project.scmProjectPath ? (
          <div className="flex min-w-0 items-center gap-2">
            <dt>Chemin SCM</dt>
            <dd className="break-all text-slate-300">
              {project.scmProjectPath}
            </dd>
          </div>
        ) : null}
      </dl>

      {lastScan && scanHref ? (
        <LastScanSummary lastScan={lastScan} scanHref={scanHref} />
      ) : (
        <div className="mt-5 rounded-xl border border-dashed border-slate-700 bg-slate-950/40 p-4">
          <p className="text-sm text-slate-400">
            Aucun scan n’a encore été ingéré pour ce projet.
          </p>
        </div>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        <Link
          to={projectHref}
          className="inline-flex text-sm font-medium text-amber-300 transition-colors hover:text-amber-200"
        >
          Voir le projet
        </Link>
      </div>
    </article>
  );
}

export function ProjectsPage() {
  const { api, logout } = useAuth();
  const [state, setState] = useState<ProjectsState>({ status: "loading" });
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });

    api.listProjects().then(
      (projects) => {
        if (!cancelled) {
          setState({ status: "success", projects });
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
        setState({
          status: "error",
          message: projectsErrorMessage(error),
        });
      },
    );

    return () => {
      cancelled = true;
    };
  }, [api, logout, refreshKey]);

  function refresh() {
    setRefreshKey((key) => key + 1);
  }

  const countLabel =
    state.status === "success"
      ? state.projects.length === 0
        ? "Aucun projet suivi"
        : state.projects.length === 1
          ? "1 projet suivi"
          : state.projects.length + " projets suivis"
      : null;

  return (
    <section aria-labelledby="projects-title" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            Tableau de bord
          </p>
          <h1
            id="projects-title"
            className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl"
          >
            Projets
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">
            Suivez le dernier scan, la couverture et la Quality Gate de chaque
            projet.
          </p>
        </div>
        {state.status === "success" ? (
          <button
            type="button"
            onClick={refresh}
            className={secondaryButtonClass}
          >
            Actualiser
          </button>
        ) : null}
      </div>

      {state.status === "loading" ? <LoadingState /> : null}

      {state.status === "error" ? (
        <ErrorState message={state.message} onRetry={refresh} />
      ) : null}

      {state.status === "success" ? (
        <>
          <p className="text-sm text-slate-400" aria-live="polite">
            {countLabel}
          </p>
          {state.projects.length === 0 ? (
            <EmptyState />
          ) : (
            <ul
              aria-label="Liste des projets"
              className="grid gap-4 xl:grid-cols-2"
            >
              {state.projects.map((project) => (
                <li key={project.id}>
                  <ProjectCard project={project} />
                </li>
              ))}
            </ul>
          )}
        </>
      ) : null}
    </section>
  );
}
