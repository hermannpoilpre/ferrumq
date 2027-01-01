import { useEffect, useId, useRef } from "react";
import type { FileCoverage, ScanIssue, SourceResponse } from "../../api/types";
import { formatPercent } from "../../lib/format";
import { SourceViewer, type SourceHighlightTone } from "../SourceViewer";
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

export type DetailSelection =
  | { kind: "issue"; issue: ScanIssue }
  | { kind: "coverage"; coverage: FileCoverage };

export type SourceLoadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "success"; source: SourceResponse };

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

export function ScanSourceDialog({
  detail,
  scope,
  hasDiff,
  sourceState,
  onRetry,
  onClose,
}: {
  detail: DetailSelection;
  scope: ScanScope;
  hasDiff: boolean;
  sourceState: SourceLoadState;
  onRetry: () => void;
  onClose: () => void;
}) {
  const titleId = useId();
  const noticeId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    dialogRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      const dialog = dialogRef.current;
      if (!dialog) {
        return;
      }
      const focusable = Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      );
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (previouslyFocused instanceof HTMLElement && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, []);

  let label: string;
  let title: string;
  let subtitle: string;
  let chips: { label: string; tone: Tone }[];
  let notice: { tone: Tone; text: string };
  let highlights: number[];
  let highlightTone: SourceHighlightTone;
  let highlightLabel: string;

  if (detail.kind === "issue") {
    const issue = detail.issue;
    const severity = severityMeta(issue.severity);
    label = "Détail du problème";
    title = issue.filePath;
    subtitle =
      issue.tool + " · " + issue.ruleId + " · " + issueLineLabel(issue);
    chips = [{ label: severity.label, tone: severity.tone }];
    if (issue.isOnNewCode) {
      chips.push({ label: "Nouveau code", tone: "neutral" });
    }
    notice = { tone: severity.tone, text: issue.message };
    highlights = issueHighlightLines(issue);
    highlightTone =
      severity.tone === "rose"
        ? "rose"
        : severity.tone === "amber"
          ? "amber"
          : "sky";
    highlightLabel = "Ligne concernée par le problème";
  } else {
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
    const linesHit = diffMode
      ? (coverage.newLinesHit ?? 0)
      : coverage.linesHit;
    label = "Détail de couverture";
    title = coverage.filePath;
    if (diffMode) {
      subtitle =
        coverage.newLinesFound === null || coverage.newLinesHit === null
          ? "Nouveau code non mesuré pour ce fichier"
          : String(linesHit) +
            " / " +
            String(linesFound) +
            " lignes du nouveau code couvertes";
    } else {
      subtitle =
        String(linesHit) + " / " + String(linesFound) + " lignes couvertes";
    }
    chips = [];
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
    highlights = uncovered;
    highlightTone = "rose";
    highlightLabel = diffMode
      ? "Ligne non couverte du nouveau code"
      : "Ligne non couverte";
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-sm sm:p-6"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={noticeId}
        tabIndex={-1}
        className="max-h-[calc(100vh-1.5rem)] w-full max-w-2xl overflow-y-auto rounded-xl border border-slate-700 bg-slate-900 p-4 shadow-2xl shadow-black/50 outline-none sm:p-5"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-wrap gap-1.5">
            {chips.map((chip, index) => (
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
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer la popup"
            className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-lg text-slate-400 transition-colors hover:bg-slate-800 hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          >
            ×
          </button>
        </div>

        <p className="mt-3 text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
          {label}
        </p>
        <h2
          id={titleId}
          className="mt-1 break-all font-mono text-base font-semibold text-white"
        >
          {title}
        </h2>
        <p className="mt-1 text-xs text-slate-400">{subtitle}</p>

        <p
          id={noticeId}
          className={
            "mt-3 rounded-lg border px-3 py-2 text-xs leading-5 " +
            noticeTone[notice.tone]
          }
        >
          {notice.text}
        </p>

        <div className="mt-4">
          {sourceState.status === "success" ? (
            <SourceViewer
              source={sourceState.source}
              highlights={highlights}
              highlightTone={highlightTone}
              highlightLabel={highlightLabel}
              compact
            />
          ) : sourceState.status === "error" ? (
            <div
              role="alert"
              className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-4"
            >
              <p className="text-sm text-rose-100">{sourceState.message}</p>
              <button
                type="button"
                onClick={onRetry}
                className="mt-3 inline-flex items-center justify-center rounded-md border border-rose-400/50 px-3 py-1.5 text-xs font-medium text-rose-100 transition-colors hover:bg-rose-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
              >
                Réessayer
              </button>
            </div>
          ) : (
            <div
              role="status"
              aria-label="Chargement du code source"
              className="flex items-center gap-3 rounded-lg border border-slate-800 bg-slate-950/60 p-5 text-sm text-slate-300"
            >
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-slate-600 border-t-amber-300"
              />
              <span>Chargement du code source…</span>
            </div>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-[11px] text-slate-500">Échap pour fermer</p>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center justify-center rounded-md border border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/60 hover:text-amber-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          >
            Fermer
          </button>
        </div>
      </div>
    </div>
  );
}
