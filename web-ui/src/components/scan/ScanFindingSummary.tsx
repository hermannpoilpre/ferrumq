import type { FileCoverage, ScanIssue } from "../../api/types";
import { formatPercent } from "../../lib/format";
import type { SourceHighlightTone } from "../SourceViewer";
import type { ScanScope } from "./ScanHeader";
import {
  coverageTone,
  fileCoveragePercent,
  issueHighlightLines,
  issueLineLabel,
  newCodeCoveragePercent,
  severityMeta,
  uncoveredLinesLabel,
  type Tone,
} from "./scanUtils";

export type FindingDetail =
  | { kind: "issue"; issue: ScanIssue }
  | { kind: "coverage"; coverage: FileCoverage };

export interface FindingPresentation {
  label: string;
  title: string;
  subtitle: string;
  chips: { label: string; tone: Tone }[];
  notice: { tone: Tone; text: string };
  highlights: number[];
  highlightTone: SourceHighlightTone;
  highlightLabel: string;
}

const chipTone: Record<Tone, string> = {
  rose: "border-rose-500/40 bg-rose-500/10 text-rose-200",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-200",
  sky: "border-sky-500/40 bg-sky-500/10 text-sky-200",
  green: "border-emerald-500/40 bg-emerald-500/10 text-emerald-200",
  neutral: "border-slate-700 bg-slate-800 text-slate-300",
};

const noticeTone: Record<Tone, string> = {
  rose: "border-rose-500/40 bg-rose-500/10 text-rose-100",
  amber: "border-amber-500/40 bg-amber-500/10 text-amber-100",
  sky: "border-sky-500/40 bg-sky-500/10 text-sky-100",
  green: "border-emerald-500/40 bg-emerald-500/10 text-emerald-100",
  neutral: "border-slate-700 bg-slate-950/50 text-slate-300",
};

export function describeFinding(
  detail: FindingDetail,
  scope: ScanScope,
  hasDiff: boolean,
): FindingPresentation {
  if (detail.kind === "issue") {
    const issue = detail.issue;
    const severity = severityMeta(issue.severity);
    const chips: { label: string; tone: Tone }[] = [
      { label: severity.label, tone: severity.tone },
    ];
    if (issue.isOnNewCode) {
      chips.push({ label: "Nouveau code", tone: "neutral" });
    }
    return {
      label: "Détail du problème",
      title: issue.filePath,
      subtitle:
        issue.tool + " · " + issue.ruleId + " · " + issueLineLabel(issue),
      chips,
      notice: { tone: severity.tone, text: issue.message },
      highlights: issueHighlightLines(issue),
      highlightTone:
        severity.tone === "rose"
          ? "rose"
          : severity.tone === "amber"
            ? "amber"
            : "sky",
      highlightLabel: "Ligne concernée par le problème",
    };
  }

  const coverage = detail.coverage;
  const diffMode = scope === "diff" && hasDiff;
  const percent = diffMode
    ? newCodeCoveragePercent(coverage)
    : fileCoveragePercent(coverage);
  const uncovered = diffMode
    ? coverage.newUncoveredLines
    : coverage.uncoveredLines;
  const linesFound = diffMode
    ? (coverage.newLinesFound ?? 0)
    : coverage.linesFound;
  const linesHit = diffMode ? (coverage.newLinesHit ?? 0) : coverage.linesHit;
  const chips: { label: string; tone: Tone }[] = [];

  if (diffMode) {
    chips.push({ label: "Nouveau code", tone: "neutral" });
  }
  chips.push({
    label: "Couverture " + formatPercent(percent),
    tone: coverageTone(percent),
  });
  if (linesFound === 0) {
    chips.push({ label: "Aucune ligne mesurée", tone: "neutral" });
  } else if (uncovered.length > 0) {
    chips.push({ label: uncoveredLinesLabel(uncovered.length), tone: "rose" });
  } else {
    chips.push({ label: "Tout est couvert", tone: "green" });
  }

  let subtitle: string;
  if (diffMode) {
    subtitle =
      coverage.newLinesFound === null || coverage.newLinesHit === null
        ? "Nouveau code non mesuré pour ce fichier"
        : String(linesHit) +
          " / " +
          String(linesFound) +
          " lignes du nouveau code couvertes";
  } else {
    subtitle = String(linesHit) + " / " + String(linesFound) + " lignes couvertes";
  }

  let notice: FindingPresentation["notice"];
  if (linesFound === 0) {
    notice = {
      tone: "neutral",
      text: diffMode
        ? "Aucune ligne exécutable du diff n’est mesurée pour ce fichier."
        : "Aucune ligne exécutable n’est mesurée pour ce fichier.",
    };
  } else if (uncovered.length > 0) {
    notice = {
      tone: "rose",
      text:
        (diffMode
          ? "Lignes non couvertes du diff : "
          : "Lignes non couvertes : ") + uncovered.join(", "),
    };
  } else {
    notice = {
      tone: "green",
      text: diffMode
        ? "Toutes les lignes mesurées du nouveau code sont couvertes."
        : "Toutes les lignes mesurées sont couvertes.",
    };
  }

  return {
    label: "Détail de couverture",
    title: coverage.filePath,
    subtitle,
    chips,
    notice,
    highlights: uncovered,
    highlightTone: "rose",
    highlightLabel: diffMode
      ? "Ligne non couverte du nouveau code"
      : "Ligne non couverte",
  };
}

export function ScanFindingSummary({
  detail,
  scope,
  hasDiff,
  titleId,
  noticeId,
}: {
  detail: FindingDetail;
  scope: ScanScope;
  hasDiff: boolean;
  titleId: string;
  noticeId: string;
}) {
  const presentation = describeFinding(detail, scope, hasDiff);

  return (
    <header className="rounded-xl border border-slate-800 bg-slate-900/60 p-5 shadow-xl shadow-black/10 sm:p-6">
      <div className="flex flex-wrap gap-1.5">
        {presentation.chips.map((chip, index) => (
          <span
            key={chip.label + "-" + String(index)}
            className={
              "inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold " +
              chipTone[chip.tone]
            }
          >
            {chip.label}
          </span>
        ))}
      </div>

      <p className="mt-3 text-xs font-semibold uppercase tracking-[0.18em] text-amber-300">
        {presentation.label}
      </p>
      <h1
        id={titleId}
        className="mt-2 break-all font-mono text-xl font-semibold text-white sm:text-2xl"
      >
        {presentation.title}
      </h1>
      <p className="mt-1 text-sm text-slate-400">{presentation.subtitle}</p>

      <p
        id={noticeId}
        className={
          "mt-4 rounded-lg border px-3 py-2 text-sm leading-6 " +
          noticeTone[presentation.notice.tone]
        }
      >
        {presentation.notice.text}
      </p>
    </header>
  );
}
