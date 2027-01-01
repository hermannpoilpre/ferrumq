import { useEffect, useId, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { ApiError } from "../api/client";
import { scanDetailErrorMessage, sourceErrorMessage } from "../api/errors";
import type { ScanDetail } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import {
  Breadcrumbs,
  type BreadcrumbItem,
} from "../components/Breadcrumbs";
import type { ScanScope } from "../components/scan/ScanHeader";
import {
  describeFinding,
  ScanFindingSummary,
  type FindingDetail,
} from "../components/scan/ScanFindingSummary";
import {
  ScanSourcePanel,
  type SourceLoadState,
} from "../components/scan/ScanSourcePanel";
import { useProjectName } from "../hooks/useProjectName";
import { shortCommit } from "../lib/format";
import {
  projectHref,
  projectsHref,
  scanHref,
} from "../lib/paths";

type ScanState =
  | { status: "loading" }
  | { status: "notFound" }
  | { status: "error"; message: string }
  | { status: "success"; scan: ScanDetail };

function resolveFinding(
  kind: "issue" | "coverage",
  scan: ScanDetail,
  targetId?: string,
): FindingDetail | undefined {
  if (!targetId) {
    return undefined;
  }
  if (kind === "issue") {
    const issue = scan.issues.find((candidate) => candidate.id === targetId);
    return issue ? { kind: "issue", issue } : undefined;
  }
  const coverage = scan.fileCoverages.find(
    (candidate) => candidate.id === targetId,
  );
  return coverage ? { kind: "coverage", coverage } : undefined;
}

function findingFilePath(detail: FindingDetail): string {
  return detail.kind === "issue"
    ? detail.issue.filePath
    : detail.coverage.filePath;
}

function ScanFindingDetailPage({ kind }: { kind: "issue" | "coverage" }) {
  const params = useParams();
  const { slug, scanId } = params;
  const targetId = kind === "issue" ? params.issueId : params.coverageId;
  const { api, logout } = useAuth();
  const projectName = useProjectName(slug);
  const [searchParams] = useSearchParams();
  const titleId = useId();
  const noticeId = useId();
  const [state, setState] = useState<ScanState>({ status: "loading" });
  const [reloadKey, setReloadKey] = useState(0);
  const [sourceReloadKey, setSourceReloadKey] = useState(0);
  const [sourceState, setSourceState] = useState<SourceLoadState>({
    status: "loading",
  });

  useEffect(() => {
    let cancelled = false;
    setState({ status: "loading" });
    setSourceState({ status: "loading" });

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

  const scan = state.status === "success" ? state.scan : null;
  const requestedScope: ScanScope =
    searchParams.get("scope") === "diff" ? "diff" : "global";
  const effectiveScope: ScanScope =
    requestedScope === "diff" && scan?.hasDiff ? "diff" : "global";
  const finding =
    scan && targetId ? resolveFinding(kind, scan, targetId) : undefined;
  const filePath = finding ? findingFilePath(finding) : undefined;

  useEffect(() => {
    let cancelled = false;

    if (!scanId || !filePath) {
      return;
    }

    setSourceState({ status: "loading" });
    api.getSource(scanId, filePath).then(
      (source) => {
        if (!cancelled) {
          setSourceState({ status: "success", source });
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
        setSourceState({
          status: "error",
          message: sourceErrorMessage(error),
        });
      },
    );

    return () => {
      cancelled = true;
    };
  }, [api, filePath, logout, scanId, sourceReloadKey]);

  const projectLabel = projectName ?? slug ?? "Projet";
  const baseItems: BreadcrumbItem[] = [{ label: "Projets", to: projectsHref() }];
  if (slug) {
    baseItems.push({ label: projectLabel, to: projectHref(slug) });
  }

  let breadcrumbItems: BreadcrumbItem[];
  if (state.status === "success") {
    const scanLabel =
      "Scan " + state.scan.branch + " · " + shortCommit(state.scan.commitSha);
    const tabLabel =
      kind === "issue" ? "Problèmes détectés" : "Couverture de code";
    const scanTarget =
      slug && scanId
        ? scanHref(slug, scanId, { scope: effectiveScope })
        : undefined;
    const tabTarget =
      slug && scanId
        ? scanHref(slug, scanId, {
            scope: effectiveScope,
            tab: kind === "issue" ? "issues" : "coverage",
          })
        : undefined;
    breadcrumbItems = [
      ...baseItems,
      {
        label: scanLabel,
        to: scanTarget,
        title: state.scan.commitSha,
      },
      { label: tabLabel, to: tabTarget },
      finding
        ? {
            label:
              kind === "issue" ? "Détail du problème" : "Détail du fichier",
            title: filePath,
          }
        : {
            label:
              kind === "issue" ? "Problème introuvable" : "Fichier introuvable",
          },
    ];
  } else if (state.status === "notFound") {
    breadcrumbItems = [...baseItems, { label: "Scan introuvable" }];
  } else {
    breadcrumbItems = [...baseItems, { label: "Scan" }];
  }

  if (state.status === "loading") {
    return (
      <section aria-label="Détail de l’analyse" className="space-y-5">
        <Breadcrumbs items={breadcrumbItems} />
        <div
          role="status"
          aria-label="Chargement du détail"
          className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-sm text-slate-300"
        >
          <span
            aria-hidden="true"
            className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-amber-300"
          />
          <span>Chargement du détail…</span>
        </div>
      </section>
    );
  }

  if (state.status === "notFound") {
    return (
      <section className="space-y-5">
        <Breadcrumbs items={breadcrumbItems} />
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
        <Breadcrumbs items={breadcrumbItems} />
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

  if (!finding) {
    const returnLabel =
      kind === "issue"
        ? "Retour aux problèmes détectés"
        : "Retour à la couverture de code";
    const returnTarget =
      slug && scanId
        ? scanHref(slug, scanId, {
            scope: effectiveScope,
            tab: kind === "issue" ? "issues" : "coverage",
          })
        : undefined;

    return (
      <section className="space-y-5">
        <Breadcrumbs items={breadcrumbItems} />
        <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-8 text-center shadow-xl shadow-black/10">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
            Erreur 404
          </p>
          <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
            {kind === "issue" ? "Problème introuvable" : "Fichier introuvable"}
          </h1>
          <p className="mx-auto mt-3 max-w-xl text-sm leading-6 text-slate-400">
            {kind === "issue"
              ? "Le problème demandé n’existe pas dans ce scan ou a été supprimé."
              : "Le fichier de couverture demandé n’existe pas dans ce scan ou a été supprimé."}
          </p>
          {returnTarget ? (
            <Link
              to={returnTarget}
              className="mt-5 inline-flex items-center justify-center rounded-md border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200"
            >
              {returnLabel}
            </Link>
          ) : null}
        </div>
      </section>
    );
  }

  const presentation = describeFinding(
    finding,
    effectiveScope,
    state.scan.hasDiff,
  );

  return (
    <section
      aria-labelledby={titleId}
      aria-describedby={noticeId}
      className="space-y-5"
    >
      <Breadcrumbs items={breadcrumbItems} />
      <ScanFindingSummary
        detail={finding}
        scope={effectiveScope}
        hasDiff={state.scan.hasDiff}
        titleId={titleId}
        noticeId={noticeId}
      />
      <ScanSourcePanel
        sourceState={sourceState}
        highlights={presentation.highlights}
        highlightTone={presentation.highlightTone}
        highlightLabel={presentation.highlightLabel}
        onRetry={() => setSourceReloadKey((key) => key + 1)}
      />
    </section>
  );
}

export function ScanIssueDetailPage() {
  return <ScanFindingDetailPage kind="issue" />;
}

export function ScanCoverageDetailPage() {
  return <ScanFindingDetailPage kind="coverage" />;
}
