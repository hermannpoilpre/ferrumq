import { useId, useState } from "react";
import type { ScanSummary } from "../../api/types";
import { formatDateTime, shortCommit } from "../../lib/format";
import {
  parseQualityGateSnapshot,
  qualityGateThresholdLines,
} from "../../lib/qualityGate";

export type ScanScope = "global" | "diff";

interface GateStatusMeta {
  label: string;
  pillClass: string;
  dotClass: string;
}

function gateStatusMeta(status: string): GateStatusMeta {
  const normalized = status.trim().toUpperCase();
  if (normalized === "PASS") {
    return {
      label: "Réussi",
      pillClass: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
      dotClass: "bg-emerald-400",
    };
  }
  if (normalized === "FAIL") {
    return {
      label: "Échec",
      pillClass: "border-rose-500/40 bg-rose-500/10 text-rose-200",
      dotClass: "bg-rose-400",
    };
  }
  return {
    label: normalized || "Sans statut",
    pillClass: "border-slate-600 bg-slate-800 text-slate-300",
    dotClass: "bg-slate-400",
  };
}

function HeaderIcon({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-3.5 w-3.5 shrink-0 text-slate-500"
    >
      <path d={path} />
    </svg>
  );
}

export function ScanHeader({
  scan,
  slug,
  titleId,
  scope,
  onScopeChange,
}: {
  scan: ScanSummary;
  slug?: string;
  titleId: string;
  scope: ScanScope;
  onScopeChange: (scope: ScanScope) => void;
}) {
  const [gateOpen, setGateOpen] = useState(false);
  const gatePanelId = useId();
  const snapshot = parseQualityGateSnapshot(scan.qualityGateSnapshot);
  const thresholds = snapshot ? qualityGateThresholdLines(snapshot) : [];
  const projectSlug = slug ?? "inconnu";
  const gate = gateStatusMeta(scan.status);
  const canUseDiff = scan.hasDiff;
  const switchLabel = !canUseDiff
    ? "Vue du diff indisponible pour ce scan"
    : scope === "diff"
      ? "Afficher le rapport global"
      : "Afficher uniquement le nouveau code";
  const scopeHint = !canUseDiff
    ? "Aucun diff détecté"
    : scope === "diff"
      ? "Vue du diff"
      : "Vue complète";

  const gateClasses =
    "inline-flex items-center gap-2 rounded-full border px-3 py-1 text-xs font-semibold " +
    gate.pillClass;

  return (
    <header className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 shadow-xl shadow-black/10 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1
              id={titleId}
              className="text-2xl font-semibold tracking-tight text-white sm:text-3xl"
            >
              Rapport d'analyse
            </h1>
            <div className="relative">
              {snapshot ? (
                <button
                  type="button"
                  aria-expanded={gateOpen}
                  aria-controls={gatePanelId}
                  onClick={() => setGateOpen((open) => !open)}
                  className={
                    gateClasses +
                    " transition-colors hover:border-amber-400/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
                  }
                >
                  <span
                    aria-hidden="true"
                    className={"h-1.5 w-1.5 rounded-full " + gate.dotClass}
                  />
                  Quality Gate · {gate.label}
                  <span
                    aria-hidden="true"
                    className={
                      "text-[10px] transition-transform " +
                      (gateOpen ? "rotate-180" : "")
                    }
                  >
                    ▾
                  </span>
                </button>
              ) : (
                <span className={gateClasses}>
                  <span
                    aria-hidden="true"
                    className={"h-1.5 w-1.5 rounded-full " + gate.dotClass}
                  />
                  Quality Gate · {gate.label}
                </span>
              )}
              {snapshot && gateOpen ? (
                <div
                  id={gatePanelId}
                  className="absolute left-0 top-full z-30 mt-2 w-72 max-w-[calc(100vw-3rem)] rounded-lg border border-slate-700 bg-slate-900 p-3 shadow-xl shadow-black/40"
                >
                  <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
                    Quality Gate appliquée
                  </p>
                  <h2 className="mt-1 text-sm font-semibold text-white">
                    {snapshot.name ?? "Quality Gate"}
                  </h2>
                  {thresholds.length > 0 ? (
                    <ul
                      aria-label="Seuils de la Quality Gate"
                      className="mt-2 space-y-1.5"
                    >
                      {thresholds.map((threshold) => (
                        <li
                          key={threshold.key}
                          className="rounded-md border border-slate-800 bg-slate-950/60 px-2.5 py-1.5 text-[11px] text-slate-200"
                        >
                          {threshold.text}
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-2 text-xs leading-5 text-slate-400">
                      Aucun seuil n’était configuré dans cet instantané.
                    </p>
                  )}
                </div>
              ) : null}
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-400">
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <HeaderIcon path="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Z" />
              <span className="sr-only">Projet </span>
              <code className="truncate font-mono text-slate-200">
                {projectSlug}
              </code>
            </span>
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <HeaderIcon path="M6 3v12a3 3 0 0 0 3 3h6M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm12 6a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm0 0V9a3 3 0 0 0-3-3h-3" />
              <span className="sr-only">Branche </span>
              <code className="truncate font-mono text-slate-200">
                {scan.branch}
              </code>
            </span>
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <HeaderIcon path="M12 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 0v14M4 15h16" />
              <span className="sr-only">Commit </span>
              <code
                title={scan.commitSha}
                className="font-mono text-slate-200"
              >
                {shortCommit(scan.commitSha)}
              </code>
            </span>
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <HeaderIcon path="M12 8v5l3 2m6-3a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
              <span className="sr-only">Date </span>
              <time dateTime={scan.createdAt} className="text-slate-300">
                {formatDateTime(scan.createdAt)}
              </time>
            </span>
            {scan.pullRequestId ? (
              <span className="text-slate-400">PR {scan.pullRequestId}</span>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-slate-200">
              {scope === "diff" ? "Nouveau code" : "Global"}
            </p>
            <p className="text-[11px] text-slate-500">{scopeHint}</p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={scope === "diff"}
            aria-label={switchLabel}
            disabled={!canUseDiff}
            onClick={() =>
              onScopeChange(scope === "diff" ? "global" : "diff")
            }
            className={
              "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-40 " +
              (scope === "diff"
                ? "border-emerald-400 bg-emerald-500/80"
                : "border-slate-600 bg-slate-800")
            }
          >
            <span
              aria-hidden="true"
              className={
                "absolute left-0.5 top-0.5 h-3.5 w-3.5 rounded-full bg-slate-100 shadow transition-transform " +
                (scope === "diff" ? "translate-x-4" : "translate-x-0")
              }
            />
          </button>
        </div>
      </div>
    </header>
  );
}
