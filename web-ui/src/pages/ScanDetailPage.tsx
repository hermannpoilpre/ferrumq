import { useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { scanDetailErrorMessage, sourceErrorMessage } from "../api/errors";
import type {
  FileCoverage,
  ScanDetail,
  ScanIssue,
  SourceResponse,
} from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { GateStatus, ScanMetrics } from "../components/ScanMetrics";
import { SourceViewer } from "../components/SourceViewer";
import { formatDateTime, formatPercent, shortCommit } from "../lib/format";
import {
  parseQualityGateSnapshot,
  qualityGateThresholdLines,
} from "../lib/qualityGate";

type ScanState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "error"; message: string }
  | { status: "success"; scan: ScanDetail };

interface SelectedFile {
  filePath: string;
  uncoveredLines: number[];
}

type SourceState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; source: SourceResponse };

const sourceButtonClass =
  "inline-flex shrink-0 items-center justify-center rounded-md border border-slate-700 px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200 aria-pressed:border-amber-400/60 aria-pressed:bg-amber-400/10 aria-pressed:text-amber-200";

function BackToProject({ slug }: { slug?: string }) {
  return (
    <Link
      to={slug ? "/projects/" + encodeURIComponent(slug) : "/projects"}
      className="inline-flex items-center gap-2 text-sm font-medium text-slate-300 transition-colors hover:text-amber-200"
    >
      <span aria-hidden="true">←</span>
      {slug ? "Retour au projet" : "Retour aux projets"}
    </Link>
  );
}

function MetadataItem({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs font-medium uppercase tracking-wide text-slate-400">
        {label}
      </dt>
      <dd className="mt-1 break-all text-sm text-slate-100">{children}</dd>
    </div>
  );
}

function issueLocation(issue: ScanIssue): string {
  if (issue.startLine === null) {
    return issue.filePath;
  }
  if (issue.endLine !== null && issue.endLine !== issue.startLine) {
    return (
      issue.filePath +
      ":" +
      String(issue.startLine) +
      "-" +
      String(issue.endLine)
    );
  }
  return issue.filePath + ":" + String(issue.startLine);
}

function severityTone(severity: string): string {
  const normalized = severity.trim().toLowerCase();
  if (normalized === "error") {
    return "border-rose-500/40 bg-rose-500/15 text-rose-200";
  }
  if (normalized === "warning") {
    return "border-amber-500/40 bg-amber-500/15 text-amber-200";
  }
  if (normalized === "note") {
    return "border-sky-500/40 bg-sky-500/15 text-sky-200";
  }
  return "border-slate-600 bg-slate-800 text-slate-300";
}

function fileCoveragePercent(coverage: FileCoverage): string {
  if (coverage.linesFound <= 0) {
    return "—";
  }
  return formatPercent((coverage.linesHit / coverage.linesFound) * 100);
}

function newCodeCoverageLabel(coverage: FileCoverage): string | null {
  if (coverage.newLinesFound === null || coverage.newLinesHit === null) {
    return null;
  }
  const percent =
    coverage.newLinesFound > 0
      ? " (" +
        formatPercent(
          (coverage.newLinesHit / coverage.newLinesFound) * 100,
        ) +
        ")"
      : "";
  return (
    "Nouveau code : " +
    String(coverage.newLinesHit) +
    " / " +
    String(coverage.newLinesFound) +
    " lignes" +
    percent
  );
}

export function ScanDetailPage() {
  const { slug, scanId } = useParams();
  const { api, logout } = useAuth();
  const idPrefix = useId();
  const [state, setState] = useState<ScanState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedFile, setSelectedFile] = useState<SelectedFile | null>(null);
  const [sourceState, setSourceState] = useState<SourceState>({
    status: "idle",
  });
  const sourceRequestId = useRef(0);
  const titleId = idPrefix + "-title";
  const gateTitleId = idPrefix + "-gate-title";
  const issuesTitleId = idPrefix + "-issues-title";
  const coverageTitleId = idPrefix + "-coverage-title";
  const sourceTitleId = idPrefix + "-source-title";

  useEffect(() => {
    let cancelled = false;
    sourceRequestId.current += 1;
    setState({ status: "loading" });
    setSelectedFile(null);
    setSourceState({ status: "idle" });

    if (!slug || !scanId) {
      setState({ status: "notFound" });
      return;
    }

    api.getScan(scanId).then(
      (scan) => {
        if (!cancelled) {
          setState({ status: "success", scan });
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
        setState({ status: "error", message: scanDetailErrorMessage(error) });
      },
    );

    return () => {
      cancelled = true;
      sourceRequestId.current += 1;
    };
  }, [api, logout, reloadKey, scanId, slug]);

  function loadSource(file: SelectedFile) {
    if (!scanId) {
      return;
    }
    const requestId = ++sourceRequestId.current;
    setSelectedFile(file);
    setSourceState({ status: "loading" });
    api.getSource(scanId, file.filePath).then(
      (source) => {
        if (requestId !== sourceRequestId.current) {
          return;
        }
        setSourceState({ status: "success", source });
      },
      (error: unknown) => {
        if (requestId !== sourceRequestId.current) {
          return;
        }
        if (error instanceof ApiError && error.status === 401) {
          logout();
          return;
        }
        setSourceState({
          status: "error",
          message: sourceErrorMessage(error),
        });
      },
    );
  }

  if (state.status === "loading") {
    return (
      <section aria-label="Rapport de scan" className="space-y-6">
        <BackToProject slug={slug} />
        <div
          role="status"
          aria-label="Chargement du scan"
          className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-300"
        >
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-amber-300"
          />
          <span>Chargement du rapport de scan…</span>
        </div>
      </section>
    );
  }

  if (state.status === "notFound") {
    return (
      <section className="space-y-6">
        <BackToProject slug={slug} />
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center shadow-xl shadow-black/10">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            Erreur 404
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            Scan introuvable
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-slate-400">
            Le scan demandé n’existe pas ou a été supprimé.
          </p>
        </div>
      </section>
    );
  }

  if (state.status === "error") {
    return (
      <section className="space-y-6">
        <BackToProject slug={slug} />
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-5 sm:p-6"
        >
          <p className="text-sm text-rose-100">{state.message}</p>
          <button
            type="button"
            onClick={() => setReloadKey((key) => key + 1)}
            className="mt-4 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-4 py-2 text-sm font-medium text-rose-100 transition-colors hover:bg-rose-500/20"
          >
            Réessayer
          </button>
        </div>
      </section>
    );
  }

  const scan = state.scan;
  const snapshot = parseQualityGateSnapshot(scan.qualityGateSnapshot);
  const snapshotThresholds = snapshot
    ? qualityGateThresholdLines(snapshot)
    : [];
  const projectSlug = slug ?? "inconnu";

  return (
    <section aria-labelledby={titleId} className="space-y-6">
      <BackToProject slug={slug} />

      <header className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
              Rapport de scan
            </p>
            <h1
              id={titleId}
              className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl"
            >
              Rapport de scan
            </h1>
          </div>
          <GateStatus status={scan.status} />
        </div>
        <dl className="grid gap-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:grid-cols-2 lg:grid-cols-4">
          <MetadataItem label="Projet">
            <code className="break-all font-mono text-xs sm:text-sm">
              {projectSlug}
            </code>
          </MetadataItem>
          <MetadataItem label="Branche">
            <code className="break-all font-mono text-xs sm:text-sm">
              {scan.branch}
            </code>
          </MetadataItem>
          <MetadataItem label="Commit">
            <code
              title={scan.commitSha}
              className="font-mono text-xs sm:text-sm"
            >
              {shortCommit(scan.commitSha)}
            </code>
          </MetadataItem>
          <MetadataItem label="Date">
            <time dateTime={scan.createdAt}>
              {formatDateTime(scan.createdAt)}
            </time>
          </MetadataItem>
          {scan.pullRequestId ? (
            <MetadataItem label="Pull request">
              PR {scan.pullRequestId}
            </MetadataItem>
          ) : null}
        </dl>
      </header>

      <ScanMetrics scan={scan} />

      {snapshot ? (
        <section
          aria-labelledby={gateTitleId}
          className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:p-6"
        >
          <p className="text-xs font-medium uppercase tracking-wide text-slate-400">
            Quality Gate appliquée
          </p>
          <h2
            id={gateTitleId}
            className="mt-1 break-words text-lg font-semibold text-white"
          >
            {snapshot.name ?? "Quality Gate"}
          </h2>
          {snapshotThresholds.length > 0 ? (
            <ul
              aria-label="Seuils de la Quality Gate"
              className="mt-4 flex flex-wrap gap-2"
            >
              {snapshotThresholds.map((threshold) => (
                <li
                  key={threshold.key}
                  className="rounded-full border border-slate-700 bg-slate-950/70 px-3 py-1 text-xs text-slate-200"
                >
                  {threshold.text}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-sm text-slate-400">
              Aucun seuil n’était configuré dans cet instantané.
            </p>
          )}
        </section>
      ) : null}

      <section
        aria-labelledby={issuesTitleId}
        className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id={issuesTitleId}
            className="text-lg font-semibold tracking-tight text-white"
          >
            Issues
          </h2>
          <span className="text-xs text-slate-400">
            {scan.issues.length === 0
              ? "Aucune"
              : scan.issues.length === 1
                ? "1 issue"
                : String(scan.issues.length) + " issues"}
          </span>
        </div>

        {scan.issues.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-slate-700 bg-slate-950/40 p-5 text-sm text-slate-300">
            Aucune issue détectée pour ce scan.
          </p>
        ) : (
          <ul aria-label="Issues du scan" className="mt-4 space-y-3">
            {scan.issues.map((issue) => (
              <li key={issue.id}>
                <article
                  aria-label={
                    "Issue " + issue.ruleId + " dans " + issue.filePath
                  }
                  className="rounded-lg border border-slate-800 bg-slate-950/60 p-4"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={
                        "inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-semibold " +
                        severityTone(issue.severity)
                      }
                    >
                      {issue.severity.trim()
                        ? issue.severity.trim().toUpperCase()
                        : "INFO"}
                    </span>
                    {issue.isOnNewCode ? (
                      <span className="inline-flex items-center rounded-full border border-amber-500/40 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                        Nouveau code
                      </span>
                    ) : null}
                    <code className="break-all font-mono text-xs text-slate-300">
                      {issue.ruleId}
                    </code>
                    <span className="text-xs text-slate-500">{issue.tool}</span>
                  </div>
                  <p className="mt-2 break-words text-sm text-slate-100">
                    {issue.message}
                  </p>
                  <p className="mt-2 break-all font-mono text-xs text-slate-400">
                    {issueLocation(issue)}
                  </p>
                </article>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section
        aria-labelledby={coverageTitleId}
        className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2
            id={coverageTitleId}
            className="text-lg font-semibold tracking-tight text-white"
          >
            Couverture par fichier
          </h2>
          <span className="text-xs text-slate-400">
            {scan.fileCoverages.length === 0
              ? "Aucune mesure"
              : scan.fileCoverages.length === 1
                ? "1 fichier"
                : String(scan.fileCoverages.length) + " fichiers"}
          </span>
        </div>

        {scan.fileCoverages.length === 0 ? (
          <p className="mt-4 rounded-lg border border-dashed border-slate-700 bg-slate-950/40 p-5 text-sm text-slate-300">
            Aucune mesure de couverture n’est disponible pour ce scan.
          </p>
        ) : (
          <ul aria-label="Couverture par fichier" className="mt-4 space-y-3">
            {scan.fileCoverages.map((coverage) => {
              const newCoverage = newCodeCoverageLabel(coverage);
              const selected = selectedFile?.filePath === coverage.filePath;
              return (
                <li key={coverage.id}>
                  <article
                    aria-label={"Couverture de " + coverage.filePath}
                    className="rounded-lg border border-slate-800 bg-slate-950/60 p-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <code className="block break-all font-mono text-sm text-slate-100">
                          {coverage.filePath}
                        </code>
                        <p className="mt-2 text-sm text-slate-300">
                          {String(coverage.linesHit) +
                            " / " +
                            String(coverage.linesFound) +
                            " lignes couvertes (" +
                            fileCoveragePercent(coverage) +
                            ")"}
                        </p>
                        {coverage.uncoveredLines.length > 0 ? (
                          <p className="mt-1 break-words text-xs text-rose-200">
                            Lignes non couvertes :{" "}
                            {coverage.uncoveredLines.join(", ")}
                          </p>
                        ) : (
                          <p className="mt-1 text-xs text-emerald-300">
                            Toutes les lignes sont couvertes.
                          </p>
                        )}
                        {newCoverage ? (
                          <p className="mt-1 text-xs text-slate-400">
                            {newCoverage}
                          </p>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          loadSource({
                            filePath: coverage.filePath,
                            uncoveredLines: coverage.uncoveredLines,
                          })
                        }
                        className={sourceButtonClass}
                      >
                        Voir le code source
                      </button>
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section
        aria-labelledby={sourceTitleId}
        className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:p-6"
      >
        <h2
          id={sourceTitleId}
          className="text-lg font-semibold tracking-tight text-white"
        >
          Code source
        </h2>

        {sourceState.status === "idle" ? (
          <p className="mt-3 text-sm text-slate-400">
            Sélectionnez un fichier dans la liste de couverture pour afficher
            son code source et ses annotations git-blame.
          </p>
        ) : null}

        {sourceState.status === "loading" ? (
          <div
            role="status"
            aria-label="Chargement du code source"
            className="mt-4 flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-5 text-sm text-slate-300"
          >
            <span
              aria-hidden="true"
              className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-amber-300"
            />
            <span>Chargement du code source…</span>
          </div>
        ) : null}

        {sourceState.status === "error" ? (
          <div
            role="alert"
            className="mt-4 rounded-lg border border-rose-500/40 bg-rose-500/10 p-5"
          >
            <p className="text-sm text-rose-100">{sourceState.message}</p>
            {selectedFile ? (
              <button
                type="button"
                onClick={() => loadSource(selectedFile)}
                className="mt-4 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-4 py-2 text-sm font-medium text-rose-100 transition-colors hover:bg-rose-500/20"
              >
                Réessayer
              </button>
            ) : null}
          </div>
        ) : null}

        {sourceState.status === "success" ? (
          <SourceViewer
            source={sourceState.source}
            uncoveredLines={selectedFile?.uncoveredLines ?? []}
          />
        ) : null}
      </section>
    </section>
  );
}
