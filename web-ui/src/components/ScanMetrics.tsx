import type { IssueCounts, ScanSummary } from "../api/types";
import { formatPercent } from "../lib/format";

function lineCoverageDetail(
  covered: number | null,
  total: number | null,
): string | null {
  if (covered === null || total === null) {
    return null;
  }
  return covered + " / " + total + " lignes";
}

export function GateStatus({ status }: { status: string | null }) {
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
      {detail ? <p className="mt-1 text-xs text-slate-400">{detail}</p> : null}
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

export function ScanMetrics({
  scan,
  className = "",
  showNewCode = true,
}: {
  scan: ScanSummary;
  className?: string;
  showNewCode?: boolean;
}) {
  return (
    <div
      className={
        (showNewCode
          ? "grid grid-cols-2 gap-3 sm:grid-cols-4"
          : "grid grid-cols-2 gap-3") +
        (className ? " " + className : "")
      }
    >
      <Metric
        label="Couverture globale"
        value={formatPercent(scan.coveragePercent)}
        detail={lineCoverageDetail(scan.coveredLines, scan.totalLines)}
      />
      {showNewCode ? (
        <Metric
          label="Nouveau code"
          value={
            scan.hasDiff
              ? formatPercent(scan.newCoveragePercent)
              : "Non applicable"
          }
          detail={
            scan.hasDiff
              ? lineCoverageDetail(scan.newLinesCovered, scan.newLinesTotal)
              : null
          }
        />
      ) : null}
      <IssueMetric label="Issues" counts={scan.issueCounts} />
      {showNewCode ? (
        <IssueMetric
          label="Nouvelles issues"
          counts={scan.hasDiff ? scan.newIssueCounts : null}
          emptyLabel={scan.hasDiff ? "Aucune donnée" : "Non applicable"}
        />
      ) : null}
    </div>
  );
}
