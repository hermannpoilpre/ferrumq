import type { QualityGate } from "../api/types";
import { formatPercent } from "./format";

export interface QualityGateThresholdValues {
  minNewCoverage: number | null;
  maxNewErrors: number | null;
  maxNewWarnings: number | null;
  minCoverage: number | null;
  maxErrors: number | null;
  maxWarnings: number | null;
}

export interface QualityGateThresholdLine {
  key: keyof QualityGateThresholdValues;
  text: string;
}

export interface QualityGateSnapshotView extends QualityGateThresholdValues {
  name: string | null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function parseQualityGateSnapshot(
  snapshot: Record<string, unknown> | null,
): QualityGateSnapshotView | null {
  if (!snapshot) {
    return null;
  }
  const name =
    typeof snapshot.name === "string" && snapshot.name.trim()
      ? snapshot.name
      : null;
  return {
    name,
    minNewCoverage: finiteNumber(snapshot.minNewCoverage),
    maxNewErrors: finiteNumber(snapshot.maxNewErrors),
    maxNewWarnings: finiteNumber(snapshot.maxNewWarnings),
    minCoverage: finiteNumber(snapshot.minCoverage),
    maxErrors: finiteNumber(snapshot.maxErrors),
    maxWarnings: finiteNumber(snapshot.maxWarnings),
  };
}

export function qualityGateThresholdLines(
  values: QualityGateThresholdValues | QualityGate,
): QualityGateThresholdLine[] {
  const lines: QualityGateThresholdLine[] = [];
  if (values.minNewCoverage !== null) {
    lines.push({
      key: "minNewCoverage",
      text:
        "Couverture du nouveau code ≥ " + formatPercent(values.minNewCoverage),
    });
  }
  if (values.maxNewErrors !== null) {
    lines.push({
      key: "maxNewErrors",
      text: "Erreurs sur le nouveau code ≤ " + String(values.maxNewErrors),
    });
  }
  if (values.maxNewWarnings !== null) {
    lines.push({
      key: "maxNewWarnings",
      text:
        "Avertissements sur le nouveau code ≤ " +
        String(values.maxNewWarnings),
    });
  }
  if (values.minCoverage !== null) {
    lines.push({
      key: "minCoverage",
      text: "Couverture globale ≥ " + formatPercent(values.minCoverage),
    });
  }
  if (values.maxErrors !== null) {
    lines.push({
      key: "maxErrors",
      text: "Erreurs ≤ " + String(values.maxErrors),
    });
  }
  if (values.maxWarnings !== null) {
    lines.push({
      key: "maxWarnings",
      text: "Avertissements ≤ " + String(values.maxWarnings),
    });
  }
  return lines;
}
