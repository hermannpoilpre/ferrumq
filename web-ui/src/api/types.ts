export interface IssueCounts {
  error: number;
  warning: number;
  note: number;
}

export interface QualityGate {
  id: string;
  name: string;
  isDefault: boolean;
  minNewCoverage: number | null;
  maxNewErrors: number | null;
  maxNewWarnings: number | null;
  minCoverage: number | null;
  maxErrors: number | null;
  maxWarnings: number | null;
  projectCount: number;
}

export interface QualityGatePayload {
  name: string;
  isDefault: boolean;
  minNewCoverage?: number | null;
  maxNewErrors?: number | null;
  maxNewWarnings?: number | null;
  minCoverage?: number | null;
  maxErrors?: number | null;
  maxWarnings?: number | null;
}

export interface ProjectResponse {
  id: string;
  slug: string;
  name: string;
  defaultBranch: string;
  scmProjectPath: string | null;
  qualityGateId: string | null;
  analysisExclusions: string[];
  coverageExclusions: string[];
}

export interface ScanSummary {
  id: string;
  branch: string;
  commitSha: string;
  pullRequestId: string | null;
  status: string;
  coveragePercent: number | null;
  totalLines: number | null;
  coveredLines: number | null;
  issueCounts: IssueCounts;
  hasDiff: boolean;
  newCoveragePercent: number | null;
  newLinesTotal: number | null;
  newLinesCovered: number | null;
  newIssueCounts: IssueCounts | null;
  qualityGateId: string | null;
  qualityGateSnapshot: Record<string, unknown> | null;
  createdAt: string;
}

export interface ProjectListItem extends ProjectResponse {
  lastScan: ScanSummary | null;
}

export interface ProjectDetail extends ProjectResponse {
  scans: ScanSummary[];
}

export interface ProjectHistoryQuery {
  branch?: string;
  pullRequestId?: string;
  limit?: number;
  offset?: number;
}

export interface UpdateProjectPayload {
  scmProjectPath?: string | null;
  qualityGateId?: string;
  analysisExclusions?: string[];
  coverageExclusions?: string[];
}

export interface ScanIssue {
  id: string;
  fingerprint: string;
  tool: string;
  ruleId: string;
  severity: string;
  message: string;
  filePath: string;
  startLine: number | null;
  endLine: number | null;
  isOnNewCode: boolean;
}

export interface FileCoverage {
  id: string;
  filePath: string;
  linesFound: number;
  linesHit: number;
  uncoveredLines: number[];
  newUncoveredLines: number[];
  newLinesFound: number | null;
  newLinesHit: number | null;
}

export interface ScanDetail extends ScanSummary {
  issues: ScanIssue[];
  fileCoverages: FileCoverage[];
}

export interface BlameRange {
  startingLine: number;
  endingLine: number;
  commitSha: string;
  authorName: string;
  committedAt: string;
}

export interface SourceResponse {
  scanId: string;
  filePath: string;
  commitSha: string;
  provider: string;
  projectPath: string;
  content: string;
  blame: BlameRange[];
  blameAvailable: boolean;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
  };
}
