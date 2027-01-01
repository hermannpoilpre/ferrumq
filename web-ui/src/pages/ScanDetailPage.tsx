import { useEffect, useId, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { scanDetailErrorMessage } from "../api/errors";
import type { ScanDetail } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import {
  Breadcrumbs,
  type BreadcrumbItem,
} from "../components/Breadcrumbs";
import { ScanCoveragePanel } from "../components/scan/ScanCoveragePanel";
import { ScanHeader, type ScanScope } from "../components/scan/ScanHeader";
import { ScanIssuesPanel } from "../components/scan/ScanIssuesPanel";
import {
  ScanResultsTabs,
  type ScanResultTab,
} from "../components/scan/ScanResultsTabs";
import { ScanSummaryCards } from "../components/scan/ScanSummaryCards";
import { useProjectName } from "../hooks/useProjectName";
import { formatPercent, shortCommit } from "../lib/format";
import {
  projectHref,
  projectsHref,
  scanCoverageHref,
  scanIssueHref,
} from "../lib/paths";

type ScanState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "error"; message: string }
  | { status: "success"; scan: ScanDetail };

export function ScanDetailPage() {
  const { slug, scanId } = useParams();
  const { api, logout } = useAuth();
  const projectName = useProjectName(slug);
  const [searchParams, setSearchParams] = useSearchParams();
  const idPrefix = useId();
  const [state, setState] = useState<ScanState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const titleId = idPrefix + "-title";
  const issuesTabId = idPrefix + "-tab-issues";
  const coverageTabId = idPrefix + "-tab-coverage";
  const issuesPanelId = idPrefix + "-panel-issues";
  const coveragePanelId = idPrefix + "-panel-coverage";

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });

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
    };
  }, [api, logout, reloadKey, scanId, slug]);

  const projectLabel = projectName ?? slug ?? "Projet";
  const baseBreadcrumbItems: BreadcrumbItem[] = [
    { label: "Projets", to: projectsHref() },
  ];
  if (slug) {
    baseBreadcrumbItems.push({
      label: projectLabel,
      to: projectHref(slug),
    });
  }

  if (state.status === "loading") {
    return (
      <section aria-label="Rapport de scan" className="space-y-5">
        <Breadcrumbs
          items={[...baseBreadcrumbItems, { label: "Scan" }]}
        />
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
      <section className="space-y-5">
        <Breadcrumbs
          items={[...baseBreadcrumbItems, { label: "Scan introuvable" }]}
        />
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
      <section className="space-y-5">
        <Breadcrumbs items={[...baseBreadcrumbItems, { label: "Scan" }]} />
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
  const requestedScope: ScanScope =
    searchParams.get("scope") === "diff" ? "diff" : "global";
  const scope: ScanScope =
    requestedScope === "diff" && scan.hasDiff ? "diff" : "global";
  const activeTab: ScanResultTab =
    searchParams.get("tab") === "coverage" ? "coverage" : "issues";
  const isDiff = scope === "diff";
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
  const projectSlug = slug ?? "";
  const scanCrumb: BreadcrumbItem = {
    label: "Scan " + scan.branch + " · " + shortCommit(scan.commitSha),
    title: scan.commitSha,
  };

  function changeScope(nextScope: ScanScope) {
    const params = new URLSearchParams(searchParams);
    if (nextScope === "diff") {
      params.set("scope", "diff");
    } else {
      params.delete("scope");
    }
    setSearchParams(params, { replace: true });
  }

  function changeTab(nextTab: ScanResultTab) {
    const params = new URLSearchParams(searchParams);
    if (nextTab === "coverage") {
      params.set("tab", "coverage");
    } else {
      params.delete("tab");
    }
    setSearchParams(params, { replace: true });
  }

  return (
    <section aria-labelledby={titleId} className="space-y-5">
      <Breadcrumbs items={[...baseBreadcrumbItems, scanCrumb]} />

      <ScanHeader
        scan={scan}
        slug={slug}
        titleId={titleId}
        scope={scope}
        onScopeChange={changeScope}
      />

      <ScanSummaryCards scan={scan} scope={scope} />

      <ScanResultsTabs
        activeTab={activeTab}
        onChange={changeTab}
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
            getIssueHref={(issue) =>
              scanIssueHref(projectSlug, scan.id, issue.id, { scope })
            }
          />
        ) : (
          <ScanCoveragePanel
            fileCoverages={visibleCoverages}
            scope={scope}
            getCoverageHref={(coverage) =>
              scanCoverageHref(projectSlug, scan.id, coverage.id, { scope })
            }
          />
        )}
      </div>
    </section>
  );
}
