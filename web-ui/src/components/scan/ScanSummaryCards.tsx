import type { IssueCounts, ScanSummary } from "../../api/types";
import { formatPercent } from "../../lib/format";
import type { ScanScope } from "./ScanHeader";
import { coverageTone, type Tone } from "./scanUtils";

const valueTone: Record<Tone, string> = {
  rose: "text-rose-300",
  amber: "text-amber-300",
  sky: "text-sky-300",
  green: "text-emerald-300",
  neutral: "text-slate-200",
};

const barTone: Record<Tone, string> = {
  rose: "bg-rose-400",
  amber: "bg-amber-400",
  sky: "bg-sky-400",
  green: "bg-emerald-400",
  neutral: "bg-slate-400",
};

const emptyCounts: IssueCounts = { error: 0, warning: 0, note: 0 };

interface MetricCard {
  key: string;
  title: string;
  value: string;
  detail: string;
  valueClass: string;
  bar?: { percent: number; tone: Tone };
}

export function ScanSummaryCards({
  scan,
  scope,
}: {
  scan: ScanSummary;
  scope: ScanScope;
}) {
  const isDiff = scope === "diff" && scan.hasDiff;
  const counts = isDiff ? (scan.newIssueCounts ?? emptyCounts) : scan.issueCounts;
  const coveragePercent = isDiff
    ? scan.newCoveragePercent
    : scan.coveragePercent;
  const coveredLines = isDiff ? scan.newLinesCovered : scan.coveredLines;
  const totalLines = isDiff ? scan.newLinesTotal : scan.totalLines;
  const coverageLabel = isDiff
    ? "Couverture nouveau code"
    : "Couverture globale";
  const coverageToneValue = coverageTone(coveragePercent);
  const barWidth =
    coveragePercent === null
      ? 0
      : Math.min(100, Math.max(0, coveragePercent));

  const cards: MetricCard[] = [
    {
      key: "coverage",
      title: coverageLabel,
      value: formatPercent(coveragePercent),
      detail:
        String(coveredLines ?? 0) + " / " + String(totalLines ?? 0) + " lignes",
      valueClass: valueTone[coverageToneValue],
      bar: { percent: barWidth, tone: coverageToneValue },
    },
    {
      key: "errors",
      title: isDiff ? "Nouvelles erreurs" : "Erreurs totales",
      value: String(counts.error),
      detail: "bloquant",
      valueClass:
        counts.error > 0 ? valueTone.rose : valueTone.neutral,
    },
    {
      key: "warnings",
      title: isDiff ? "Nouveaux avertissements" : "Avertissements totaux",
      value: String(counts.warning),
      detail: "à examiner",
      valueClass:
        counts.warning > 0 ? valueTone.amber : valueTone.neutral,
    },
    {
      key: "notes",
      title: isDiff ? "Nouvelles notes" : "Notes totales",
      value: String(counts.note),
      detail: "information",
      valueClass: counts.note > 0 ? valueTone.sky : valueTone.neutral,
    },
  ];

  return (
    <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
      {cards.map((card) => (
        <div
          key={card.key}
          role="group"
          aria-label={card.title}
          className="flex min-w-0 flex-col rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 shadow-xl shadow-black/10"
        >
          <p className="text-[11px] font-semibold uppercase leading-tight tracking-wide text-slate-400">
            {card.title}
          </p>
          <p
            className={
              "mt-1 text-2xl font-semibold tracking-tight " + card.valueClass
            }
          >
            {card.value}
          </p>
          {card.bar ? (
            <div
              aria-hidden="true"
              className="mt-2 h-1 overflow-hidden rounded-full bg-slate-800"
            >
              <div
                className={"h-full rounded-full " + barTone[card.bar.tone]}
                style={{ width: card.bar.percent + "%" }}
              />
            </div>
          ) : null}
          <p className="mt-auto pt-1.5 text-[11px] text-slate-500">
            {card.detail}
          </p>
        </div>
      ))}
    </div>
  );
}
