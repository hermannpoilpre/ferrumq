export type ScanScopeParam = "global" | "diff";
export type ScanTabParam = "issues" | "coverage";

interface ScanQueryOptions {
  scope?: ScanScopeParam;
  tab?: ScanTabParam;
}

export function projectsHref(): string {
  return "/projects";
}

export function projectHref(slug: string): string {
  return "/projects/" + encodeURIComponent(slug);
}

export function projectAdminHref(slug: string): string {
  return projectHref(slug) + "/admin";
}

function queryString(params: URLSearchParams): string {
  const value = params.toString();
  return value ? "?" + value : "";
}

function scanBaseHref(slug: string, scanId: string): string {
  return projectHref(slug) + "/scans/" + encodeURIComponent(scanId);
}

export function scanHref(
  slug: string,
  scanId: string,
  options: ScanQueryOptions = {},
): string {
  const params = new URLSearchParams();
  if (options.scope === "diff") {
    params.set("scope", "diff");
  }
  if (options.tab) {
    params.set("tab", options.tab);
  }
  return scanBaseHref(slug, scanId) + queryString(params);
}

export function scanIssueHref(
  slug: string,
  scanId: string,
  issueId: string,
  options: Pick<ScanQueryOptions, "scope"> = {},
): string {
  const params = new URLSearchParams();
  if (options.scope === "diff") {
    params.set("scope", "diff");
  }
  return (
    scanBaseHref(slug, scanId) +
    "/issues/" +
    encodeURIComponent(issueId) +
    queryString(params)
  );
}

export function scanCoverageHref(
  slug: string,
  scanId: string,
  coverageId: string,
  options: Pick<ScanQueryOptions, "scope"> = {},
): string {
  const params = new URLSearchParams();
  if (options.scope === "diff") {
    params.set("scope", "diff");
  }
  return (
    scanBaseHref(slug, scanId) +
    "/coverage/" +
    encodeURIComponent(coverageId) +
    queryString(params)
  );
}
