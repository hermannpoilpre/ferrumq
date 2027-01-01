import type { ScanIssue } from "../../api/types";
import type { ScanScope } from "./ScanHeader";
import { issueLocation, severityMeta, type Tone } from "./scanUtils";

const issueGridColumns =
  "lg:grid-cols-[100px_minmax(110px,1.05fr)_minmax(180px,1.9fr)_minmax(140px,1.35fr)_16px]";

const severityText: Record<Tone, string> = {
  rose: "text-rose-300",
  amber: "text-amber-300",
  sky: "text-sky-300",
  green: "text-emerald-300",
  neutral: "text-slate-400",
};

const severityDot: Record<Tone, string> = {
  rose: "bg-rose-400",
  amber: "bg-amber-400",
  sky: "bg-sky-400",
  green: "bg-emerald-400",
  neutral: "bg-slate-400",
};

export function ScanIssuesPanel({
  issues,
  scope,
  onSelectIssue,
}: {
  issues: ScanIssue[];
  scope: ScanScope;
  onSelectIssue: (issue: ScanIssue) => void;
}) {
  const scopeLabel = scope === "diff" ? "Vue du diff" : "Vue globale";
  const countLabel =
    issues.length === 0
      ? "Aucun problème"
      : issues.length === 1
        ? "1 problème"
        : String(issues.length) + " problèmes";

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60 shadow-xl shadow-black/10">
      <div
        aria-hidden="true"
        className={
          "hidden border-b border-slate-800 bg-slate-950/40 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 lg:grid lg:gap-x-2 " +
          issueGridColumns
        }
      >
        <span>Sévérité</span>
        <span>Règle</span>
        <span>Message</span>
        <span>Emplacement</span>
        <span />
      </div>

      {issues.length === 0 ? (
        <div className="flex flex-col items-center px-4 py-10 text-center">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/10 text-base text-emerald-300"
          >
            ✓
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-200">
            Aucun problème détecté
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Aucun problème ne remonte pour ce périmètre.
          </p>
        </div>
      ) : (
        <ul aria-label="Problèmes détectés" className="divide-y divide-slate-800">
          {issues.map((issue) => {
            const severity = severityMeta(issue.severity);
            return (
              <li key={issue.id}>
                <button
                  type="button"
                  onClick={() => onSelectIssue(issue)}
                  className={
                    "grid w-full grid-cols-[minmax(0,1fr)_16px] items-start gap-x-3 gap-y-1.5 px-3 py-3 text-left transition-colors hover:bg-slate-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-300 lg:items-center lg:gap-x-2 lg:gap-y-0 lg:py-2.5 " +
                    issueGridColumns
                  }
                >
                  <span
                    className={
                      "col-start-1 row-start-1 inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wide lg:col-start-1 lg:row-start-1 " +
                      severityText[severity.tone]
                    }
                  >
                    <span
                      aria-hidden="true"
                      className={
                        "h-1.5 w-1.5 shrink-0 rounded-full " +
                        severityDot[severity.tone]
                      }
                    />
                    {severity.label}
                  </span>
                  <span className="col-start-1 row-start-2 min-w-0 lg:col-start-2 lg:row-start-1">
                    <span className="block truncate font-mono text-xs text-slate-200">
                      {issue.ruleId}
                    </span>
                    <span className="block truncate text-[10px] text-slate-500">
                      {issue.tool}
                    </span>
                  </span>
                  <span className="col-start-1 row-start-3 min-w-0 break-words text-sm text-slate-200 lg:col-start-3 lg:row-start-1 lg:truncate lg:text-xs">
                    {issue.message}
                  </span>
                  <span
                    className="col-start-1 row-start-4 min-w-0 break-all font-mono text-[11px] text-slate-400 lg:col-start-4 lg:row-start-1 lg:truncate"
                    title={issueLocation(issue)}
                  >
                    {issueLocation(issue)}
                  </span>
                  <span
                    aria-hidden="true"
                    className="col-start-2 row-start-1 self-center text-right text-slate-500 lg:col-start-5 lg:row-start-1"
                  >
                    ›
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="border-t border-slate-800 px-3 py-2 text-[11px] text-slate-500">
        {scopeLabel} · {countLabel}
      </div>
    </div>
  );
}
