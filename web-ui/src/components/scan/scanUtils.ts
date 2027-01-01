import type { FileCoverage, ScanIssue } from "../../api/types";

export type Tone = "rose" | "amber" | "sky" | "green" | "neutral";

export interface SeverityMeta {
  key: "error" | "warning" | "note" | "info";
  label: string;
  tone: Tone;
}

export function severityMeta(severity: string): SeverityMeta {
  const normalized = severity.trim().toLowerCase();
  if (normalized === "error") {
    return { key: "error", label: "Erreur", tone: "rose" };
  }
  if (normalized === "warning") {
    return { key: "warning", label: "Avertissement", tone: "amber" };
  }
  if (normalized === "note") {
    return { key: "note", label: "Note", tone: "sky" };
  }
  return {
    key: "info",
    label: severity.trim() ? severity.trim().toUpperCase() : "INFO",
    tone: "neutral",
  };
}

export function issueLocation(issue: ScanIssue): string {
  if (issue.startLine === null) {
    return issue.filePath;
  }
  if (issue.endLine !== null && issue.endLine !== issue.startLine) {
    return (
      issue.filePath +
      ":" +
      String(issue.startLine) +
      "-" +
      String(issue.endLine)
    );
  }
  return issue.filePath + ":" + String(issue.startLine);
}

export function issueLineLabel(issue: ScanIssue): string {
  if (issue.startLine === null) {
    return "sans ligne";
  }
  if (issue.endLine !== null && issue.endLine > issue.startLine) {
    return "lignes " + String(issue.startLine) + " à " + String(issue.endLine);
  }
  return "ligne " + String(issue.startLine);
}

export function issueHighlightLines(issue: ScanIssue): number[] {
  if (issue.startLine === null) {
    return [];
  }
  const start = issue.startLine;
  const end =
    issue.endLine !== null && issue.endLine >= start
      ? issue.endLine
      : start;
  const lines: number[] = [];
  for (let line = start; line <= end; line += 1) {
    lines.push(line);
  }
  return lines;
}

export function fileCoveragePercent(coverage: FileCoverage): number | null {
  if (coverage.linesFound <= 0) {
    return null;
  }
  return (coverage.linesHit / coverage.linesFound) * 100;
}

export function newCodeCoveragePercent(coverage: FileCoverage): number | null {
  if (
    coverage.newLinesFound === null ||
    coverage.newLinesHit === null ||
    coverage.newLinesFound <= 0
  ) {
    return null;
  }
  return (coverage.newLinesHit / coverage.newLinesFound) * 100;
}

export function coverageTone(percent: number | null): Tone {
  if (percent === null) {
    return "neutral";
  }
  if (percent >= 80) {
    return "green";
  }
  if (percent >= 60) {
    return "amber";
  }
  return "rose";
}

export function tableUncoveredBadge(
  uncoveredCount: number,
  linesFound: number,
): { label: string; tone: Tone } {
  if (linesFound === 0) {
    return { label: "Aucune ligne", tone: "neutral" };
  }
  if (uncoveredCount === 0) {
    return { label: "100 % couvert", tone: "green" };
  }
  return {
    label:
      String(uncoveredCount) +
      " non couverte" +
      (uncoveredCount > 1 ? "s" : ""),
    tone: "rose",
  };
}

export function uncoveredLinesLabel(uncoveredCount: number): string {
  if (uncoveredCount === 0) {
    return "Aucune ligne non couverte";
  }
  return (
    String(uncoveredCount) +
    " ligne" +
    (uncoveredCount > 1 ? "s" : "") +
    " non couverte" +
    (uncoveredCount > 1 ? "s" : "")
  );
}
