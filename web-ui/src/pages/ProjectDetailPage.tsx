import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import {
  projectDetailErrorMessage,
  projectScansErrorMessage,
} from "../api/errors";
import type { ProjectDetail, QualityGate, ScanSummary } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { ScanStatusBadge } from "../components/ScanStatusBadge";
import {
  formatCompactDateTime,
  formatDateTime,
  formatPercent,
  shortCommit,
} from "../lib/format";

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
  "mt-1.5 block w-full rounded-lg border border-slate-700 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 outline-none transition-colors placeholder:text-slate-500 focus:border-amber-300 focus:ring-2 focus:ring-amber-300/20";

const primaryButtonClass =
  "inline-flex items-center justify-center rounded-lg bg-amber-400 px-4 py-2 text-sm font-semibold text-slate-950 transition-colors hover:bg-amber-300 disabled:cursor-wait disabled:opacity-70";

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200 disabled:cursor-wait disabled:opacity-60";

const adminButtonClass =
  "inline-flex items-center justify-center gap-2 rounded-lg border border-slate-700 bg-slate-950/60 px-4 py-2.5 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200";

function BranchIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      className={className}
    >
      <circle cx="4" cy="3" r="1.5" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="4" cy="13" r="1.5" stroke="currentColor" strokeWidth="1.2" />
      <circle cx="12" cy="5" r="1.5" stroke="currentColor" strokeWidth="1.2" />
      <path
        d="M4 4.5v7m0-4.5c0-1.4 1.1-2 2.7-2H8c1.2 0 2.3-.4 2.8-1.3"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeLinecap="round"
      />
    </svg>
  );
}

function GearIcon({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <circle cx="12" cy="12" r="3.2" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06-2.12 2.12-.06-.06a1.7 1.7 0 0 0-1.88-.34 1.7 1.7 0 0 0-1.03 1.56V20h-3v-.09A1.7 1.7 0 0 0 10.7 18.4a1.7 1.7 0 0 0-1.88.34l-.06.06-2.12-2.12.06-.06A1.7 1.7 0 0 0 7.04 14.7a1.7 1.7 0 0 0-1.56-1.03H5.4v-3h.09A1.7 1.7 0 0 0 7.04 9.64a1.7 1.7 0 0 0-.34-1.88l-.06-.06 2.12-2.12.06.06a1.7 1.7 0 0 0 1.88.34A1.7 1.7 0 0 0 11.73 4.4V4.3h3v.09a1.7 1.7 0 0 0 1.03 1.56 1.7 1.7 0 0 0 1.88-.34l.06-.06 2.12 2.12-.06.06a1.7 1.7 0 0 0-.34 1.88 1.7 1.7 0 0 0 1.56 1.03h.09v3h-.09A1.7 1.7 0 0 0 19.4 15Z" />
    </svg>
  );
}

function lineCoverageDetail(
  covered: number | null,
  total: number | null,
): string | null {
  if (covered === null || total === null) {
    return null;
  }
  return covered + " / " + total + " lignes";
}

function ScanHistoryRow({
  scan,
  projectHref,
}: {
  scan: ScanSummary;
  projectHref: string;
}) {
  const commit = shortCommit(scan.commitSha);
  const scanHref = projectHref + "/scans/" + encodeURIComponent(scan.id);
  const normalizedStatus = scan.status.trim().toUpperCase();
  const coverageWidth =
    scan.coveragePercent === null
      ? 0
      : Math.min(100, Math.max(0, scan.coveragePercent));
  const coverageDetail = lineCoverageDetail(
    scan.coveredLines,
    scan.totalLines,
  );
  const coverageTone =
    normalizedStatus === "FAIL" ? "bg-rose-400" : "bg-emerald-400";
  const diffErrors =
    scan.hasDiff && scan.newIssueCounts ? scan.newIssueCounts.error : null;

  return (
    <tr
      aria-label={"Scan " + commit + " sur " + scan.branch}
      className="transition-colors hover:bg-slate-800/25"
    >
      <td className="px-4 py-2.5">
        <ScanStatusBadge status={scan.status} />
      </td>
      <td className="px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <BranchIcon className="h-3.5 w-3.5 shrink-0 text-slate-500" />
          <span
            title={scan.branch}
            className="max-w-[11rem] truncate font-mono text-xs text-slate-200"
          >
            {scan.branch}
          </span>
          {scan.pullRequestId ? (
            <span className="rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 text-[10px] text-slate-400">
              PR {scan.pullRequestId}
            </span>
          ) : null}
        </div>
      </td>
      <td className="px-4 py-2.5">
        <code
          title={scan.commitSha}
          className="rounded border border-slate-700 bg-slate-950/60 px-2 py-1 font-mono text-[11px] text-slate-300"
        >
          {commit}
        </code>
      </td>
      <td className="px-4 py-2.5">
        <div
          role="group"
          aria-label="Couverture globale"
          className="min-w-[130px]"
        >
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-xs font-semibold text-slate-100">
              {formatPercent(scan.coveragePercent)}
            </span>
            {coverageDetail ? (
              <span className="text-[11px] text-slate-500">
                {coverageDetail}
              </span>
            ) : null}
          </div>
          <div
            role="progressbar"
            aria-label="Couverture du scan"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(coverageWidth)}
            className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-slate-800"
          >
            <div
              className={"h-full rounded-full " + coverageTone}
              style={{ width: coverageWidth + "%" }}
            />
          </div>
          {scan.hasDiff ? (
            <p className="mt-1 text-[11px] text-slate-500">
              Diff : {formatPercent(scan.newCoveragePercent)}
            </p>
          ) : null}
        </div>
      </td>
      <td className="px-4 py-2.5">
        <div role="group" aria-label="Erreurs">
          <span className="text-xs font-semibold text-rose-300">
            {scan.issueCounts.error}
          </span>
          {diffErrors !== null ? (
            <p className="mt-0.5 text-[11px] text-slate-500">
              Diff : {diffErrors}
            </p>
          ) : null}
        </div>
      </td>
      <td className="px-4 py-2.5">
        <div role="group" aria-label="Avertissements">
          <span className="text-xs font-semibold text-amber-300">
            {scan.issueCounts.warning}
          </span>
          <p className="mt-0.5 text-[11px] text-slate-500">
            Notes : {scan.issueCounts.note}
          </p>
        </div>
      </td>
      <td className="whitespace-nowrap px-4 py-2.5">
        <time
          dateTime={scan.createdAt}
          title={formatDateTime(scan.createdAt)}
          className="text-xs text-slate-400"
        >
          {formatCompactDateTime(scan.createdAt)}
        </time>
      </td>
      <td className="px-4 py-2.5 text-right">
        <Link
          to={scanHref}
          aria-label={
            "Détails du scan " + commit + " sur " + scan.branch
          }
          className="inline-flex items-center gap-1 whitespace-nowrap text-xs font-semibold text-amber-300 transition-colors hover:text-amber-200"
        >
          Détails
          <span aria-hidden="true">›</span>
        </Link>
      </td>
    </tr>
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

    api
      .getProject(slug, {
        branch: nextFilters.branch || undefined,
        pullRequestId: nextFilters.pullRequestId || undefined,
        limit: PAGE_SIZE,
        offset: 0,
      })
      .then(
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

    api
      .getProject(slug, {
        branch: filters.branch || undefined,
        pullRequestId: filters.pullRequestId || undefined,
        limit: PAGE_SIZE,
        offset,
      })
      .then(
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
      )
      .finally(() => {
        if (requestId === scanRequestId.current) {
          setLoadingMore(false);
        }
      });
  }

  function retryProject() {
    setReloadKey((key) => key + 1);
  }

  const projectLabel =
    state.status === "success" ? state.project.name : (slug ?? "Projet");
  const breadcrumbItems = [
    { label: "Projets", to: "/projects" },
    { label: projectLabel },
  ];

  if (state.status === "loading") {
    return (
      <section aria-label="Détail du projet" className="space-y-6">
        <Breadcrumbs items={breadcrumbItems} />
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
        <Breadcrumbs items={breadcrumbItems} />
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
        <Breadcrumbs items={breadcrumbItems} />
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
  const latestScan = project.scans[0] ?? null;
  const hasActiveFilters = filters.branch !== "" || filters.pullRequestId !== "";
  const scanCountLabel =
    scansState.status === "success"
      ? scansState.scans.length === 0
        ? "Aucun scan"
        : scansState.scans.length === 1
          ? "1 scan"
          : scansState.scans.length + " scans"
      : null;
  const projectHref = "/projects/" + encodeURIComponent(project.slug);
  const adminHref = projectHref + "/admin";

  return (
    <section aria-labelledby="project-detail-title" className="space-y-6">
      <Breadcrumbs items={breadcrumbItems} />

      <header className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:p-6">
        <div className="flex flex-col gap-5 xl:flex-row xl:items-center xl:justify-between">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
              Détail du projet
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-2">
              <h1
                id="project-detail-title"
                className="break-words text-2xl font-semibold tracking-tight text-white sm:text-3xl"
              >
                {project.name}
              </h1>
              {latestScan ? (
                <span className="inline-flex flex-wrap items-center gap-2 rounded-full border border-slate-700 bg-slate-950/60 px-3 py-1 text-xs text-slate-300">
                  <span>Dernier scan</span>
                  <ScanStatusBadge status={latestScan.status} />
                </span>
              ) : (
                <span className="rounded-full border border-slate-700 bg-slate-950/60 px-3 py-1 text-xs text-slate-400">
                  Aucun scan
                </span>
              )}
            </div>
            <dl className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-400 sm:text-sm">
              <div className="flex items-center gap-2">
                <dt className="sr-only">Slug</dt>
                <dd className="rounded-md border border-slate-700 bg-slate-950/60 px-2 py-0.5 font-mono text-xs text-slate-300">
                  {project.slug}
                </dd>
              </div>
              <div className="flex items-center gap-1.5">
                <dt className="flex items-center gap-1.5">
                  <BranchIcon className="h-3.5 w-3.5 text-slate-500" />
                  <span>Branche par défaut :</span>
                </dt>
                <dd className="font-mono text-xs text-slate-200">
                  {project.defaultBranch}
                </dd>
              </div>
            </dl>
          </div>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <div className="rounded-lg border border-slate-800 bg-slate-950/60 px-4 py-3">
              <p className="text-[11px] font-medium uppercase tracking-wide text-slate-400">
                Quality Gate
              </p>
              <p className="mt-1 text-sm font-semibold text-slate-100">
                {gateLabel}
              </p>
              <p className="mt-1 text-xs text-slate-400">
                {latestScan ? (
                  <>
                    Couv. globale :{" "}
                    <span className="font-medium text-slate-200">
                      {formatPercent(latestScan.coveragePercent)}
                    </span>
                    {latestScan.hasDiff ? (
                      <>
                        {" · "}Couv. diff :{" "}
                        <span className="font-medium text-slate-200">
                          {formatPercent(latestScan.newCoveragePercent)}
                        </span>
                      </>
                    ) : null}
                  </>
                ) : (
                  "Aucune analyse"
                )}
              </p>
            </div>
            <Link to={adminHref} className={adminButtonClass}>
              <GearIcon className="h-4 w-4" />
              Administration
            </Link>
          </div>
        </div>
      </header>

      <section aria-labelledby="scan-history-title" className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
              Analyses
            </p>
            <h2
              id="scan-history-title"
              className="mt-1 text-xl font-semibold tracking-tight text-white"
            >
              Historique des scans
            </h2>
          </div>
          {scanCountLabel ? (
            <p className="text-xs text-slate-400" aria-live="polite">
              {scanCountLabel}
            </p>
          ) : null}
        </div>

        <form
          onSubmit={handleFilterSubmit}
          noValidate
          aria-label="Filtrer les scans"
          className="grid items-end gap-3 rounded-xl border border-slate-800 bg-slate-900/60 p-4 shadow-xl shadow-black/10 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"
        >
          <div>
            <label
              htmlFor={idPrefix + "-filter-branch"}
              className="block text-xs font-medium uppercase tracking-wide text-slate-400"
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
              className="block text-xs font-medium uppercase tracking-wide text-slate-400"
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
          <div className="flex flex-wrap items-center gap-2">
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

        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60 shadow-xl shadow-black/10">
          {scansState.status === "loading" ? (
            <div
              role="status"
              aria-label="Chargement des scans"
              className="flex items-center gap-3 bg-slate-950/40 p-5 text-sm text-slate-300"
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
              className="bg-rose-500/10 p-5 text-sm text-rose-100"
            >
              <p>{scansState.message}</p>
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
            scansState.scans.length === 0 ? (
              <div className="p-6 text-center">
                <p className="text-sm text-slate-300">
                  {hasActiveFilters
                    ? "Aucun scan ne correspond aux filtres."
                    : "Aucun scan n’a encore été ingéré pour ce projet."}
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table
                  aria-label="Historique des scans"
                  className="w-full min-w-[980px] border-collapse text-left text-sm"
                >
                  <thead className="border-b border-slate-800 bg-slate-950/50 text-[11px] font-medium uppercase tracking-wide text-slate-400">
                    <tr>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Statut
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Branche
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Commit
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Couverture
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Erreurs
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Avertissements
                      </th>
                      <th scope="col" className="px-4 py-2.5 font-medium">
                        Date d’analyse
                      </th>
                      <th scope="col" className="px-4 py-2.5 text-right font-medium">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {scansState.scans.map((scan) => (
                      <ScanHistoryRow
                        key={scan.id}
                        scan={scan}
                        projectHref={projectHref}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )
          ) : null}

          {loadMoreError ? (
            <div
              role="alert"
              className="border-t border-slate-800 bg-rose-500/10 p-5 text-sm text-rose-100"
            >
              <p>{loadMoreError}</p>
              <button
                type="button"
                onClick={handleLoadMore}
                className="mt-4 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-4 py-2 text-sm font-medium text-rose-100 transition-colors hover:bg-rose-500/20"
              >
                Réessayer
              </button>
            </div>
          ) : null}

          {scansState.status === "success" && scansState.hasMore ? (
            <div className="flex justify-center border-t border-slate-800 p-4">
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
        </div>
      </section>
    </section>
  );
}
