import type { FileCoverage } from "../../api/types";
import { formatPercent } from "../../lib/format";
import type { ScanScope } from "./ScanHeader";
import {
  coverageTone,
  fileCoveragePercent,
  newCodeCoveragePercent,
  tableUncoveredBadge,
  type Tone,
} from "./scanUtils";

const coverageGridColumns =
  "lg:grid-cols-[minmax(0,1.55fr)_110px_80px_70px_minmax(130px,1fr)_16px]";

const barTone: Record<Tone, string> = {
  rose: "bg-rose-400",
  amber: "bg-amber-400",
  sky: "bg-sky-400",
  green: "bg-emerald-400",
  neutral: "bg-slate-400",
};

const badgeTone: Record<Tone, string> = {
  rose: "border-rose-500/40 bg-rose-500/10 text-rose-200",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-200",
  sky: "border-sky-500/40 bg-sky-500/10 text-sky-200",
  green: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  neutral: "border-slate-700 bg-slate-900 text-slate-400",
};

export function ScanCoveragePanel({
  fileCoverages,
  scope,
  onSelectCoverage,
}: {
  fileCoverages: FileCoverage[];
  scope: ScanScope;
  onSelectCoverage: (coverage: FileCoverage) => void;
}) {
  const isDiff = scope === "diff";
  const scopeLabel = isDiff ? "Vue du diff" : "Vue globale";
  const countLabel =
    fileCoverages.length === 0
      ? "Aucun fichier"
      : fileCoverages.length === 1
        ? "1 fichier"
        : String(fileCoverages.length) + " fichiers";

  return (
    <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60 shadow-xl shadow-black/10">
      <div
        aria-hidden="true"
        className={
          "hidden border-b border-slate-800 bg-slate-950/40 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-slate-500 lg:grid lg:gap-x-2 " +
          coverageGridColumns
        }
      >
        <span>Fichier source</span>
        <span>Couverture</span>
        <span>Nouv. code</span>
        <span>Lignes</span>
        <span>{isDiff ? "Non couv. diff" : "Non couvertes"}</span>
        <span />
      </div>

      {fileCoverages.length === 0 ? (
        <div className="flex flex-col items-center px-4 py-10 text-center">
          <div
            aria-hidden="true"
            className="flex h-10 w-10 items-center justify-center rounded-full border border-slate-700 bg-slate-950/60 text-slate-400"
          >
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
            >
              <path d="M4 6h16M4 12h16M4 18h10" />
            </svg>
          </div>
          <p className="mt-3 text-sm font-semibold text-slate-200">
            Aucune mesure de couverture disponible
          </p>
          <p className="mt-1 text-xs text-slate-500">
            Aucune mesure de couverture n’est disponible pour ce périmètre.
          </p>
        </div>
      ) : (
        <ul aria-label="Couverture par fichier" className="divide-y divide-slate-800">
          {fileCoverages.map((coverage) => {
            const percent = fileCoveragePercent(coverage);
            const percentTone = coverageTone(percent);
            const newPercent = newCodeCoveragePercent(coverage);
            const uncoveredCount = isDiff
              ? coverage.newUncoveredLines.length
              : coverage.uncoveredLines.length;
            const badge = tableUncoveredBadge(
              uncoveredCount,
              isDiff
                ? (coverage.newLinesFound ?? 0)
                : coverage.linesFound,
            );
            const width =
              percent === null ? 0 : Math.min(100, Math.max(0, percent));
            return (
              <li key={coverage.id}>
                <button
                  type="button"
                  onClick={() => onSelectCoverage(coverage)}
                  className={
                    "grid w-full grid-cols-[minmax(0,1fr)_16px] items-start gap-x-3 gap-y-2 px-3 py-3 text-left transition-colors hover:bg-slate-800/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-300 lg:items-center lg:gap-x-2 lg:gap-y-0 lg:py-2.5 " +
                    coverageGridColumns
                  }
                >
                  <span className="col-start-1 row-start-1 flex min-w-0 items-center gap-1.5 lg:col-start-1 lg:row-start-1">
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
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6Zm0 0v6h6" />
                    </svg>
                    <code className="truncate font-mono text-xs text-slate-200">
                      {coverage.filePath}
                    </code>
                  </span>

                  <span className="col-span-2 col-start-1 row-start-2 flex items-center gap-2 lg:col-span-1 lg:col-start-2 lg:row-start-1">
                    <span
                      aria-hidden="true"
                      className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-slate-800 lg:w-12 lg:flex-none"
                    >
                      <span
                        className={
                          "block h-full rounded-full " + barTone[percentTone]
                        }
                        style={{ width: width + "%" }}
                      />
                    </span>
                    <span className="w-12 shrink-0 text-right font-mono text-[11px] text-slate-300">
                      {formatPercent(percent)}
                    </span>
                  </span>

                  <span className="hidden font-mono text-[11px] text-slate-300 lg:col-start-3 lg:row-start-1 lg:block">
                    {formatPercent(newPercent)}
                  </span>

                  <span className="hidden font-mono text-[11px] text-slate-400 lg:col-start-4 lg:row-start-1 lg:block">
                    {String(coverage.linesHit) + " / " + String(coverage.linesFound)}
                  </span>

                  <span className="col-start-1 row-start-3 lg:col-start-5 lg:row-start-1">
                    <span
                      className={
                        "inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold " +
                        badgeTone[badge.tone]
                      }
                    >
                      {badge.label}
                    </span>
                  </span>

                  <span
                    aria-hidden="true"
                    className="col-start-2 row-start-1 self-center text-right text-slate-500 lg:col-start-6 lg:row-start-1"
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
