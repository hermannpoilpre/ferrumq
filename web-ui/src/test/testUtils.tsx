import { render } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import App from "../App";
import type {
  FileCoverage,
  ProjectDetail,
  ProjectListItem,
  QualityGate,
  ScanDetail,
  ScanIssue,
  ScanSummary,
  SourceResponse,
} from "../api/types";
import {
  clearSessionAuthorization,
  storeSessionAuthorization,
} from "../auth/basic";

export const TEST_AUTHORIZATION = "Basic YWRtaW46cGFzc3dvcmQ=";

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

export function apiErrorResponse(
  status: number,
  code: string,
  message: string,
): Response {
  return jsonResponse({ error: { code, message } }, status);
}

export function noContentResponse(): Response {
  return new Response(null, { status: 204 });
}

export function makeQualityGate(
  overrides: Partial<QualityGate> = {},
): QualityGate {
  return {
    id: "gate-1",
    name: "FerrumQ Way (Défaut)",
    isDefault: true,
    minNewCoverage: 80,
    maxNewErrors: 0,
    maxNewWarnings: null,
    minCoverage: 75,
    maxErrors: 0,
    maxWarnings: null,
    projectCount: 1,
    ...overrides,
  };
}

export function makeScan(overrides: Partial<ScanSummary> = {}): ScanSummary {
  return {
    id: "scan-1",
    branch: "main",
    commitSha: "a1b2c3d4e5f6",
    pullRequestId: null,
    status: "PASS",
    coveragePercent: 85.5,
    totalLines: 1000,
    coveredLines: 855,
    issueCounts: { error: 0, warning: 0, note: 0 },
    hasDiff: false,
    newCoveragePercent: null,
    newLinesTotal: null,
    newLinesCovered: null,
    newIssueCounts: null,
    qualityGateId: "gate-1",
    qualityGateSnapshot: { name: "Default" },
    createdAt: "2026-12-29T18:23:00Z",
    ...overrides,
  };
}

export function makeScanIssue(
  overrides: Partial<ScanIssue> = {},
): ScanIssue {
  return {
    id: "issue-1",
    fingerprint: "fingerprint-1",
    tool: "clippy",
    ruleId: "clippy::unwrap_used",
    severity: "warning",
    message: "Évitez unwrap() dans le code de production.",
    filePath: "src/lib.rs",
    startLine: 12,
    endLine: 12,
    isOnNewCode: true,
    ...overrides,
  };
}

export function makeFileCoverage(
  overrides: Partial<FileCoverage> = {},
): FileCoverage {
  return {
    id: "coverage-1",
    filePath: "src/lib.rs",
    linesFound: 100,
    linesHit: 85,
    uncoveredLines: [12, 18],
    newUncoveredLines: [16, 18],
    newLinesFound: 20,
    newLinesHit: 18,
    ...overrides,
  };
}

export function makeScanDetail(
  overrides: Partial<ScanDetail> = {},
): ScanDetail {
  return {
    ...makeScan(),
    issues: [makeScanIssue()],
    fileCoverages: [makeFileCoverage()],
    ...overrides,
  };
}

export function makeSourceResponse(
  overrides: Partial<SourceResponse> = {},
): SourceResponse {
  return {
    scanId: "scan-1",
    filePath: "src/lib.rs",
    commitSha: "a1b2c3d4e5f6",
    provider: "github",
    projectPath: "acme/core-api",
    content: [
      "fn main() {",
      '    println!("hello");',
      "}",
      ...Array.from({ length: 17 }, (_, index) => "// ligne " + String(index + 4)),
    ].join("\n"),
    blame: [
      {
        startingLine: 1,
        endingLine: 20,
        commitSha: "a1b2c3d4e5f6",
        authorName: "Ada Lovelace",
        committedAt: "2026-12-28T10:00:00Z",
      },
    ],
    blameAvailable: true,
    ...overrides,
  };
}

export function makeProject(
  overrides: Partial<ProjectListItem> = {},
): ProjectListItem {
  return {
    id: "project-1",
    slug: "core-api",
    name: "Core API",
    defaultBranch: "main",
    scmProjectPath: "acme/core-api",
    qualityGateId: "gate-1",
    analysisExclusions: [],
    coverageExclusions: [],
    lastScan: makeScan(),
    ...overrides,
  };
}

export function makeProjectDetail(
  overrides: Partial<ProjectDetail> = {},
): ProjectDetail {
  return {
    id: "project-1",
    slug: "core-api",
    name: "Core API",
    defaultBranch: "main",
    scmProjectPath: "acme/core-api",
    qualityGateId: "gate-1",
    analysisExclusions: [],
    coverageExclusions: [],
    scans: [makeScan()],
    ...overrides,
  };
}

interface RenderAppOptions {
  initialPath?: string;
  authenticated?: boolean;
  authorization?: string;
}

export function renderApp({
  initialPath = "/projects",
  authenticated = true,
  authorization = TEST_AUTHORIZATION,
}: RenderAppOptions = {}) {
  if (authenticated) {
    storeSessionAuthorization(authorization);
  } else {
    clearSessionAuthorization();
  }

  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <App />
    </MemoryRouter>,
  );
}
