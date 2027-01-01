import { useEffect, useId, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { scanDetailErrorMessage, sourceErrorMessage } from "../api/errors";
import type { ScanDetail } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ScanCoveragePanel } from "../components/scan/ScanCoveragePanel";
import { ScanHeader, type ScanScope } from "../components/scan/ScanHeader";
import { ScanIssuesPanel } from "../components/scan/ScanIssuesPanel";
import {
  ScanResultsTabs,
  type ScanResultTab,
} from "../components/scan/ScanResultsTabs";
import {
  ScanSourceDialog,
  type DetailSelection,
  type SourceLoadState,
} from "../components/scan/ScanSourceDialog";
import { ScanSummaryCards } from "../components/scan/ScanSummaryCards";
import { formatPercent } from "../lib/format";

type ScanState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "error"; message: string }
  | { status: "success"; scan: ScanDetail };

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

export function ScanDetailPage() {
  const { slug, scanId } = useParams();
  const { api, logout } = useAuth();
  const idPrefix = useId();
  const [state, setState] = useState<ScanState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [scope, setScope] = useState<ScanScope>("global");
  const [activeTab, setActiveTab] = useState<ScanResultTab>("issues");
  const [detail, setDetail] = useState<DetailSelection | null>(null);
  const [sourceState, setSourceState] = useState<SourceLoadState>({
    status: "idle",
  });
  const sourceRequestId = useRef(0);
  const titleId = idPrefix + "-title";
  const issuesTabId = idPrefix + "-tab-issues";
  const coverageTabId = idPrefix + "-tab-coverage";
  const issuesPanelId = idPrefix + "-panel-issues";
  const coveragePanelId = idPrefix + "-panel-coverage";

  useEffect(() => {
    let cancelled = false;
    sourceRequestId.current += 1;
    setState({ status: "loading" });
    setScope("global");
    setActiveTab("issues");
    setDetail(null);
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

  function loadSource(selection: DetailSelection) {
    if (!scanId) {
      return;
    }
    const requestId = ++sourceRequestId.current;
    const filePath =
      selection.kind === "issue"
        ? selection.issue.filePath
        : selection.coverage.filePath;
    setDetail(selection);
    setSourceState({ status: "loading" });
    api.getSource(scanId, filePath).then(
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

  function closeDetail() {
    sourceRequestId.current += 1;
    setDetail(null);
    setSourceState({ status: "idle" });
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
  const isDiff = scope === "diff" && scan.hasDiff;
  const visibleIssues = isDiff
    ? scan.issues.filter((issue) => issue.isOnNewCode)
    : scan.issues;
  const visibleCoverages = isDiff
    ? scan.fileCoverages.filter((coverage) => (coverage.newLinesFound ?? 0) > 0)
    : scan.fileCoverages;
  const coverageLabel = formatPercent(
    isDiff ? scan.newCoveragePercent : scan.coveragePercent,
  );
  const activePanelId =
    activeTab === "issues" ? issuesPanelId : coveragePanelId;
  const activeTabId = activeTab === "issues" ? issuesTabId : coverageTabId;
  const dialogKey = detail
    ? detail.kind === "issue"
      ? "issue-" + detail.issue.id
      : "coverage-" + detail.coverage.id
    : "";

  return (
    <section aria-labelledby={titleId} className="space-y-5">
      <BackToProject slug={slug} />

      <ScanHeader
        scan={scan}
        slug={slug}
        titleId={titleId}
        scope={scope}
        onScopeChange={setScope}
      />

      <ScanSummaryCards scan={scan} scope={scope} />

      <ScanResultsTabs
        activeTab={activeTab}
        onChange={setActiveTab}
        issueCount={visibleIssues.length}
        coverageLabel={coverageLabel}
        issuesTabId={issuesTabId}
        coverageTabId={coverageTabId}
        issuesPanelId={issuesPanelId}
        coveragePanelId={coveragePanelId}
      />

      <div
        role="tabpanel"
        id={activePanelId}
        aria-labelledby={activeTabId}
        tabIndex={0}
        className="rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
      >
        {activeTab === "issues" ? (
          <ScanIssuesPanel
            issues={visibleIssues}
            scope={scope}
            onSelectIssue={(issue) => loadSource({ kind: "issue", issue })}
          />
        ) : (
          <ScanCoveragePanel
            fileCoverages={visibleCoverages}
            scope={scope}
            onSelectCoverage={(coverage) =>
              loadSource({ kind: "coverage", coverage })
            }
          />
        )}
      </div>

      {detail ? (
        <ScanSourceDialog
          key={dialogKey}
          detail={detail}
          scope={scope}
          hasDiff={scan.hasDiff}
          sourceState={sourceState}
          onRetry={() => loadSource(detail)}
          onClose={closeDetail}
        />
      ) : null}
    </section>
  );
}
