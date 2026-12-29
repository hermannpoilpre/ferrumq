import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readSessionAuthorization } from "../auth/basic";
import {
  apiErrorResponse,
  jsonResponse,
  makeFileCoverage,
  makeScanDetail,
  makeScanIssue,
  makeSourceResponse,
  renderApp,
} from "../test/testUtils";

type FetchHandler = (
  url: URL,
  method: string,
  init?: RequestInit,
) => Response | Promise<Response> | undefined;

function stubFetch(handler: FetchHandler) {
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const raw =
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url;
      const url = new URL(raw, "http://localhost");
      const method = (init?.method ?? "GET").toUpperCase();
      const response = await handler(url, method, init);
      if (!response) {
        throw new Error(
          "Unexpected fetch " + method + " " + url.pathname + url.search,
        );
      }
      return response;
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function isScanUrl(url: URL): boolean {
  return url.pathname === "/api/v1/scans/scan-42";
}

function isSourceUrl(url: URL): boolean {
  return url.pathname === "/api/v1/source";
}

function scanDetailFixture() {
  return makeScanDetail({
    id: "scan-42",
    branch: "feature/clean",
    commitSha: "abcdef1234567890",
    pullRequestId: "42",
    status: "FAIL",
    coveragePercent: 85.5,
    totalLines: 1000,
    coveredLines: 855,
    issueCounts: { error: 0, warning: 1, note: 0 },
    hasDiff: true,
    newCoveragePercent: 90,
    newLinesTotal: 20,
    newLinesCovered: 18,
    newIssueCounts: { error: 0, warning: 1, note: 0 },
    qualityGateSnapshot: {
      name: "Strict",
      minNewCoverage: 85,
      maxNewErrors: 1,
      maxNewWarnings: null,
      minCoverage: 75,
      maxErrors: 2,
      maxWarnings: null,
    },
    issues: [makeScanIssue()],
    fileCoverages: [makeFileCoverage()],
  });
}

describe("ScanDetailPage", () => {
  it("shows a loading state then renders metadata, metrics, issues and coverages", async () => {
    let resolveScan: (response: Response) => void = () => undefined;
    const scanPromise = new Promise<Response>((resolve) => {
      resolveScan = resolve;
    });
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return scanPromise;
      }
    });

    renderApp({
      initialPath: "/projects/core-api/scans/scan-42",
      authenticated: true,
    });

    expect(
      screen.getByRole("status", { name: "Chargement du scan" }),
    ).toHaveTextContent("Chargement du rapport de scan…");
    resolveScan(jsonResponse(scanDetailFixture()));

    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "Rapport de scan",
    });
    expect(
      screen.getByRole("link", { name: /Retour au projet/ }),
    ).toHaveAttribute("href", "/projects/core-api");

    const header = heading.closest("header");
    expect(header).not.toBeNull();
    const headerScope = within(header as HTMLElement);
    expect(headerScope.getByText("core-api")).toBeInTheDocument();
    expect(headerScope.getByText("feature/clean")).toBeInTheDocument();
    expect(headerScope.getByText("abcdef1")).toHaveAttribute(
      "title",
      "abcdef1234567890",
    );
    expect(headerScope.getByText("PR 42")).toBeInTheDocument();
    expect(headerScope.getByText("FAIL")).toBeInTheDocument();

    expect(
      screen.getByRole("group", { name: "Couverture globale" }),
    ).toHaveTextContent("85,5 %");
    expect(
      screen.getByRole("group", { name: "Couverture globale" }),
    ).toHaveTextContent("855 / 1000 lignes");

    expect(
      screen.getByRole("heading", { level: 2, name: "Strict" }),
    ).toBeInTheDocument();
    const thresholds = screen.getByRole("list", {
      name: "Seuils de la Quality Gate",
    });
    expect(thresholds).toHaveTextContent("Couverture du nouveau code ≥ 85 %");
    expect(thresholds).toHaveTextContent("Erreurs sur le nouveau code ≤ 1");
    expect(thresholds).toHaveTextContent("Couverture globale ≥ 75 %");
    expect(thresholds).toHaveTextContent("Erreurs ≤ 2");

    const issues = screen.getByRole("list", { name: "Issues du scan" });
    const issue = within(issues).getByRole("article", {
      name: "Issue clippy::unwrap_used dans src/lib.rs",
    });
    expect(within(issue).getByText("WARNING")).toBeInTheDocument();
    expect(within(issue).getByText("Nouveau code")).toBeInTheDocument();
    expect(within(issue).getByText("clippy")).toBeInTheDocument();
    expect(
      within(issue).getByText("Évitez unwrap() dans le code de production."),
    ).toBeInTheDocument();
    expect(within(issue).getByText("src/lib.rs:12")).toBeInTheDocument();

    const coverages = screen.getByRole("list", {
      name: "Couverture par fichier",
    });
    const coverage = within(coverages).getByRole("article", {
      name: "Couverture de src/lib.rs",
    });
    expect(
      within(coverage).getByText("85 / 100 lignes couvertes (85 %)"),
    ).toBeInTheDocument();
    expect(
      within(coverage).getByText("Lignes non couvertes : 12, 18"),
    ).toBeInTheDocument();
    expect(
      within(coverage).getByText("Nouveau code : 18 / 20 lignes (90 %)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Sélectionnez un fichier dans la liste de couverture/),
    ).toBeInTheDocument();
  });

  it("renders empty sections and omits optional metadata", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(
          makeScanDetail({
            id: "scan-42",
            branch: "main",
            commitSha: "abcdef1234567890",
            pullRequestId: null,
            status: "PASS",
            qualityGateSnapshot: null,
            issues: [],
            fileCoverages: [],
          }),
        );
      }
    });

    renderApp({
      initialPath: "/projects/core-api/scans/scan-42",
      authenticated: true,
    });

    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "Rapport de scan",
    });
    const header = within(heading.closest("header") as HTMLElement);
    expect(header.queryByText("Pull request")).not.toBeInTheDocument();
    expect(screen.queryByText("Quality Gate appliquée")).not.toBeInTheDocument();

    const issuesSection = screen.getByRole("region", { name: "Issues" });
    expect(within(issuesSection).getByText("Aucune")).toBeInTheDocument();
    expect(
      within(issuesSection).getByText("Aucune issue détectée pour ce scan."),
    ).toBeInTheDocument();

    const coverageSection = screen.getByRole("region", {
      name: "Couverture par fichier",
    });
    expect(within(coverageSection).getByText("Aucune mesure")).toBeInTheDocument();
    expect(
      within(coverageSection).getByText(
        "Aucune mesure de couverture n’est disponible pour ce scan.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Sélectionnez un fichier dans la liste de couverture/),
    ).toBeInTheDocument();
  });

  it("renders fallback gate labels, issue locations and coverage edge cases", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(
          makeScanDetail({
            id: "scan-42",
            branch: "main",
            commitSha: "abcdef1234567890",
            qualityGateSnapshot: {},
            issues: [
              makeScanIssue({
                id: "issue-1",
                ruleId: "rule.no-line",
                filePath: "README.md",
                startLine: null,
                endLine: null,
                severity: "error",
                isOnNewCode: false,
              }),
              makeScanIssue({
                id: "issue-2",
                ruleId: "rule.range",
                startLine: 4,
                endLine: 8,
                severity: "note",
                isOnNewCode: false,
              }),
              makeScanIssue({
                id: "issue-3",
                ruleId: "rule.blank",
                startLine: 7,
                endLine: 7,
                severity: "   ",
                isOnNewCode: true,
              }),
            ],
            fileCoverages: [
              makeFileCoverage({
                id: "coverage-empty",
                filePath: "src/empty.rs",
                linesFound: 0,
                linesHit: 0,
                uncoveredLines: [],
                newLinesFound: null,
                newLinesHit: null,
              }),
              makeFileCoverage({
                id: "coverage-full",
                filePath: "src/full.rs",
                linesFound: 2,
                linesHit: 2,
                uncoveredLines: [],
                newLinesFound: 0,
                newLinesHit: 0,
              }),
            ],
          }),
        );
      }
    });

    renderApp({
      initialPath: "/projects/core-api/scans/scan-42",
      authenticated: true,
    });

    expect(
      await screen.findByRole("heading", { level: 2, name: "Quality Gate" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Aucun seuil n’était configuré dans cet instantané."),
    ).toBeInTheDocument();

    const issuesSection = screen.getByRole("region", { name: "Issues" });
    expect(within(issuesSection).getByText("3 issues")).toBeInTheDocument();

    const issueWithoutLine = within(issuesSection).getByRole("article", {
      name: "Issue rule.no-line dans README.md",
    });
    expect(within(issueWithoutLine).getByText("ERROR")).toBeInTheDocument();
    expect(within(issueWithoutLine).queryByText("Nouveau code")).not.toBeInTheDocument();
    expect(within(issueWithoutLine).getByText("README.md")).toBeInTheDocument();

    const issueRange = within(issuesSection).getByRole("article", {
      name: "Issue rule.range dans src/lib.rs",
    });
    expect(within(issueRange).getByText("NOTE")).toBeInTheDocument();
    expect(within(issueRange).getByText("src/lib.rs:4-8")).toBeInTheDocument();

    const issueSingleLine = within(issuesSection).getByRole("article", {
      name: "Issue rule.blank dans src/lib.rs",
    });
    expect(within(issueSingleLine).getByText("INFO")).toBeInTheDocument();
    expect(within(issueSingleLine).getByText("Nouveau code")).toBeInTheDocument();
    expect(within(issueSingleLine).getByText("src/lib.rs:7")).toBeInTheDocument();

    const coverageSection = screen.getByRole("region", {
      name: "Couverture par fichier",
    });
    expect(within(coverageSection).getByText("2 fichiers")).toBeInTheDocument();

    const emptyCoverage = within(coverageSection).getByRole("article", {
      name: "Couverture de src/empty.rs",
    });
    expect(
      within(emptyCoverage).getByText("0 / 0 lignes couvertes (—)"),
    ).toBeInTheDocument();
    expect(
      within(emptyCoverage).getByText("Toutes les lignes sont couvertes."),
    ).toBeInTheDocument();
    expect(within(emptyCoverage).queryByText(/Nouveau code :/)).not.toBeInTheDocument();

    const fullCoverage = within(coverageSection).getByRole("article", {
      name: "Couverture de src/full.rs",
    });
    expect(
      within(fullCoverage).getByText("2 / 2 lignes couvertes (100 %)"),
    ).toBeInTheDocument();
    expect(
      within(fullCoverage).getByText("Nouveau code : 0 / 0 lignes"),
    ).toBeInTheDocument();
    expect(
      within(fullCoverage).queryByText(/Nouveau code : 0 \/ 0 lignes \(/),
    ).not.toBeInTheDocument();
  });

  it("logs out when loading source code returns 401", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanDetailFixture());
      }
      if (isSourceUrl(url)) {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderApp({
      initialPath: "/projects/core-api/scans/scan-42",
      authenticated: true,
    });

    const coverage = await screen.findByRole("article", {
      name: "Couverture de src/lib.rs",
    });
    fireEvent.click(
      within(coverage).getByRole("button", { name: "Voir le code source" }),
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(readSessionAuthorization()).toBeNull();
    });
  });

  it("loads source code, blame annotations and uncovered line markers", async () => {
    let resolveSource: (response: Response) => void = () => undefined;
    const sourcePromise = new Promise<Response>((resolve) => {
      resolveSource = resolve;
    });
    stubFetch((url) => {
      if (isScanUrl(url)) {
        const detail = scanDetailFixture();
        detail.fileCoverages = [makeFileCoverage({ uncoveredLines: [2] })];
        return jsonResponse(detail);
      }
      if (isSourceUrl(url)) {
        expect(url.searchParams.get("scanId")).toBe("scan-42");
        expect(url.searchParams.get("filePath")).toBe("src/lib.rs");
        return sourcePromise;
      }
    });
    const source = makeSourceResponse({
      content: ["fn main() {", "    let x = 1;", "}"].join("\n"),
      blame: [
        {
          startingLine: 1,
          endingLine: 1,
          commitSha: "1111111111111111",
          authorName: "Ada Lovelace",
          committedAt: "2026-12-28T10:00:00Z",
        },
        {
          startingLine: 2,
          endingLine: 3,
          commitSha: "2222222222222222",
          authorName: "Grace Hopper",
          committedAt: "2026-12-28T11:00:00Z",
        },
      ],
    });

    renderApp({
      initialPath: "/projects/core-api/scans/scan-42",
      authenticated: true,
    });

    const coverage = await screen.findByRole("article", {
      name: "Couverture de src/lib.rs",
    });
    const button = within(coverage).getByRole("button", {
      name: "Voir le code source",
    });
    fireEvent.click(button);

    expect(
      screen.getByRole("status", { name: "Chargement du code source" }),
    ).toHaveTextContent("Chargement du code source…");
    resolveSource(jsonResponse(source));

    const codeList = await screen.findByRole("list", {
      name: "Code source",
    });
    expect(within(codeList).getByText("fn main() {")).toBeInTheDocument();
    expect(within(codeList).getByText(/let x = 1;/)).toBeInTheDocument();
    expect(within(codeList).getByText("Ada Lovelace")).toBeInTheDocument();
    expect(within(codeList).getByText("Grace Hopper")).toBeInTheDocument();
    expect(within(codeList).getByText("1111111")).toBeInTheDocument();
    expect(within(codeList).getByText("2222222")).toBeInTheDocument();
    expect(
      within(codeList).getByTitle("Ligne non couverte"),
    ).toHaveTextContent(/2/);
    expect(
      screen.getByText(
        "Les lignes surlignées ne sont pas couvertes par les tests.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("github")).toBeInTheDocument();
    expect(screen.getByText("acme/core-api")).toBeInTheDocument();
    expect(button).toHaveAttribute("aria-pressed", "true");
  });

  it("shows source provider errors and retries loading the selected file", async () => {
    let sourceCalls = 0;
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanDetailFixture());
      }
      if (isSourceUrl(url)) {
        sourceCalls += 1;
        if (sourceCalls === 1) {
          return apiErrorResponse(
            503,
            "service_unavailable",
            "SCM source provider is not configured",
          );
        }
        return jsonResponse(makeSourceResponse());
      }
    });

    renderApp({
      initialPath: "/projects/core-api/scans/scan-42",
      authenticated: true,
    });

    const coverage = await screen.findByRole("article", {
      name: "Couverture de src/lib.rs",
    });
    fireEvent.click(
      within(coverage).getByRole("button", { name: "Voir le code source" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "La récupération du code source n’est pas disponible : aucune forge SCM n’est configurée sur le serveur.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByRole("list", { name: "Code source" }),
    ).toBeInTheDocument();
    expect(sourceCalls).toBe(2);
  });

  it("renders a not found state for an unknown scan", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return apiErrorResponse(404, "not_found", "scan not found");
      }
    });

    renderApp({
      initialPath: "/projects/core-api/scans/scan-42",
      authenticated: true,
    });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Scan introuvable" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Retour au projet/ }),
    ).toHaveAttribute("href", "/projects/core-api");
  });

  it("shows a load error and retries the scan request", async () => {
    let scanCalls = 0;
    stubFetch((url) => {
      if (isScanUrl(url)) {
        scanCalls += 1;
        if (scanCalls === 1) {
          return apiErrorResponse(500, "internal_error", "boom");
        }
        return jsonResponse(scanDetailFixture());
      }
    });

    renderApp({
      initialPath: "/projects/core-api/scans/scan-42",
      authenticated: true,
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger le rapport de scan (HTTP 500).",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Rapport de scan",
      }),
    ).toBeInTheDocument();
    expect(scanCalls).toBe(2);
  });

  it("logs out when loading the scan returns 401", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderApp({
      initialPath: "/projects/core-api/scans/scan-42",
      authenticated: true,
    });

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(readSessionAuthorization()).toBeNull();
    });
  });
});
