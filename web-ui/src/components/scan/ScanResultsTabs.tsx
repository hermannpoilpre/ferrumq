import { useRef } from "react";
import type { KeyboardEvent } from "react";

export type ScanResultTab = "issues" | "coverage";

export function ScanResultsTabs({
  activeTab,
  onChange,
  issueCount,
  coverageLabel,
  issuesTabId,
  coverageTabId,
  issuesPanelId,
  coveragePanelId,
}: {
  activeTab: ScanResultTab;
  onChange: (tab: ScanResultTab) => void;
  issueCount: number;
  coverageLabel: string;
  issuesTabId: string;
  coverageTabId: string;
  issuesPanelId: string;
  coveragePanelId: string;
}) {
  const issuesRef = useRef<HTMLButtonElement>(null);
  const coverageRef = useRef<HTMLButtonElement>(null);

  function selectTab(next: ScanResultTab, focus: boolean) {
    onChange(next);
    if (focus) {
      (next === "issues" ? issuesRef : coverageRef).current?.focus();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
      return;
    }
    event.preventDefault();
    selectTab(activeTab === "issues" ? "coverage" : "issues", true);
  }

  const tabClass =
    "inline-flex shrink-0 items-center gap-2 rounded-lg px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 sm:text-sm";
  const countClass =
    "inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold";

  return (
    <div
      role="tablist"
      aria-label="Résultats du scan"
      onKeyDown={handleKeyDown}
      className="inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border border-slate-800 bg-slate-950/60 p-1"
    >
      <button
        ref={issuesRef}
        id={issuesTabId}
        type="button"
        role="tab"
        aria-selected={activeTab === "issues"}
        aria-controls={issuesPanelId}
        tabIndex={activeTab === "issues" ? 0 : -1}
        onClick={() => selectTab("issues", false)}
        className={
          tabClass +
          " " +
          (activeTab === "issues"
            ? "bg-slate-800 text-white"
            : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200")
        }
      >
        Problèmes détectés
        <span
          className={
            countClass +
            " " +
            (activeTab === "issues"
              ? "border-amber-400/30 bg-amber-400/10 text-amber-200"
              : "border-slate-700 bg-slate-900 text-slate-400")
          }
        >
          {issueCount}
        </span>
      </button>
      <button
        ref={coverageRef}
        id={coverageTabId}
        type="button"
        role="tab"
        aria-selected={activeTab === "coverage"}
        aria-controls={coveragePanelId}
        tabIndex={activeTab === "coverage" ? 0 : -1}
        onClick={() => selectTab("coverage", false)}
        className={
          tabClass +
          " " +
          (activeTab === "coverage"
            ? "bg-slate-800 text-white"
            : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200")
        }
      >
        Couverture de code
        <span
          className={
            countClass +
            " " +
            (activeTab === "coverage"
              ? "border-emerald-400/30 bg-emerald-400/10 text-emerald-200"
              : "border-slate-700 bg-slate-900 text-slate-400")
          }
        >
          {coverageLabel}
        </span>
      </button>
    </div>
  );
}
