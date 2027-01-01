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

function renderScanPage() {
  return renderApp({
    initialPath: "/projects/core-api/scans/scan-42",
    authenticated: true,
  });
}

describe("ScanDetailPage", () => {
  it("affiche l’en-tête, les métriques globales, les onglets et le détail de la Quality Gate", async () => {
    let resolveScan: (response: Response) => void = () => undefined;
    const scanPromise = new Promise<Response>((resolve) => {
      resolveScan = resolve;
    });
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return scanPromise;
      }
    });

    renderScanPage();

    expect(
      screen.getByRole("status", { name: "Chargement du scan" }),
    ).toHaveTextContent("Chargement du rapport de scan…");
    resolveScan(jsonResponse(scanDetailFixture()));

    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "Rapport d'analyse",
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
    expect(headerScope.getByText("Vue complète")).toBeInTheDocument();

    const gateButton = headerScope.getByRole("button", {
      name: "Quality Gate · Échec",
    });
    expect(gateButton).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(gateButton);
    expect(gateButton).toHaveAttribute("aria-expanded", "true");
    expect(
      headerScope.getByRole("heading", { level: 2, name: "Strict" }),
    ).toBeInTheDocument();
    const thresholds = headerScope.getByRole("list", {
      name: "Seuils de la Quality Gate",
    });
    expect(thresholds).toHaveTextContent("Couverture du nouveau code ≥ 85 %");
    expect(thresholds).toHaveTextContent("Erreurs sur le nouveau code ≤ 1");
    expect(thresholds).toHaveTextContent("Couverture globale ≥ 75 %");
    expect(thresholds).toHaveTextContent("Erreurs ≤ 2");
    fireEvent.click(gateButton);
    expect(
      headerScope.queryByRole("heading", { level: 2, name: "Strict" }),
    ).not.toBeInTheDocument();

    expect(
      screen.getByRole("group", { name: "Couverture globale" }),
    ).toHaveTextContent("85,5 %");
    expect(
      screen.getByRole("group", { name: "Couverture globale" }),
    ).toHaveTextContent("855 / 1000 lignes");
    expect(
      screen.getByRole("group", { name: "Erreurs totales" }),
    ).toHaveTextContent("0");
    expect(
      screen.getByRole("group", { name: "Avertissements totaux" }),
    ).toHaveTextContent("1");
    expect(
      screen.getByRole("group", { name: "Notes totales" }),
    ).toHaveTextContent("0");

    const issuesTab = screen.getByRole("tab", {
      name: /Problèmes détectés/,
    });
    const coverageTab = screen.getByRole("tab", {
      name: /Couverture de code/,
    });
    expect(issuesTab).toHaveAttribute("aria-selected", "true");
    expect(issuesTab).toHaveTextContent("1");
    expect(coverageTab).toHaveAttribute("aria-selected", "false");
    expect(coverageTab).toHaveTextContent("85,5 %");

    const issues = screen.getByRole("list", { name: "Problèmes détectés" });
    const issue = within(issues).getByRole("button", {
      name: /clippy::unwrap_used/,
    });
    expect(within(issue).getByText("Avertissement")).toBeInTheDocument();
    expect(within(issue).getByText("clippy")).toBeInTheDocument();
    expect(
      within(issue).getByText("Évitez unwrap() dans le code de production."),
    ).toBeInTheDocument();
    expect(within(issue).getByText("src/lib.rs:12")).toBeInTheDocument();

    fireEvent.click(coverageTab);
    expect(coverageTab).toHaveAttribute("aria-selected", "true");
    const coverages = screen.getByRole("list", {
      name: "Couverture par fichier",
    });
    const coverage = within(coverages).getByRole("button", {
      name: /src\/lib\.rs/,
    });
    expect(within(coverage).getByText("85 %")).toBeInTheDocument();
    expect(within(coverage).getByText("90 %")).toBeInTheDocument();
    expect(within(coverage).getByText("85 / 100")).toBeInTheDocument();
    expect(within(coverage).getByText("2 non couvertes")).toBeInTheDocument();
  });

  it("adapte les métriques, les onglets et les listes au périmètre du diff", async () => {
    const detail = scanDetailFixture();
    detail.issueCounts = { error: 1, warning: 1, note: 0 };
    detail.newIssueCounts = { error: 1, warning: 0, note: 0 };
    detail.issues = [
      makeScanIssue({
        id: "issue-new",
        ruleId: "rule.nouveau",
        isOnNewCode: true,
      }),
      makeScanIssue({
        id: "issue-old",
        ruleId: "rule.ancien",
        isOnNewCode: false,
      }),
    ];
    detail.fileCoverages = [
      makeFileCoverage({
        uncoveredLines: [12, 18],
        newUncoveredLines: [16],
      }),
      makeFileCoverage({
        id: "coverage-old",
        filePath: "src/old.rs",
        uncoveredLines: [4],
        newUncoveredLines: [],
        newLinesFound: 0,
        newLinesHit: 0,
      }),
    ];
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(detail);
      }
    });

    renderScanPage();
    await screen.findByRole("heading", {
      level: 1,
      name: "Rapport d'analyse",
    });

    const issuesTab = screen.getByRole("tab", { name: /Problèmes détectés/ });
    expect(issuesTab).toHaveTextContent("2");
    fireEvent.click(screen.getByRole("switch", {
      name: "Afficher uniquement le nouveau code",
    }));

    expect(
      screen.getByRole("switch", { name: "Afficher le rapport global" }),
    ).toHaveAttribute("aria-checked", "true");
    expect(
      screen.getByRole("group", { name: "Couverture nouveau code" }),
    ).toHaveTextContent("90 %");
    expect(
      screen.getByRole("group", { name: "Couverture nouveau code" }),
    ).toHaveTextContent("18 / 20 lignes");
    expect(
      screen.getByRole("group", { name: "Nouvelles erreurs" }),
    ).toHaveTextContent("1");
    expect(
      screen.getByRole("group", { name: "Nouveaux avertissements" }),
    ).toHaveTextContent("0");
    expect(
      screen.getByRole("group", { name: "Nouvelles notes" }),
    ).toHaveTextContent("0");

    expect(
      screen.getByRole("tab", { name: /Problèmes détectés/ }),
    ).toHaveTextContent("1");
    expect(
      screen.getByRole("tab", { name: /Couverture de code/ }),
    ).toHaveTextContent("90 %");
    const issues = screen.getByRole("list", { name: "Problèmes détectés" });
    expect(
      within(issues).getByRole("button", { name: /rule\.nouveau/ }),
    ).toBeInTheDocument();
    expect(
      within(issues).queryByRole("button", { name: /rule\.ancien/ }),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Couverture de code/ }));
    let coverages = screen.getByRole("list", {
      name: "Couverture par fichier",
    });
    expect(
      within(coverages).queryByRole("button", { name: /src\/old\.rs/ }),
    ).not.toBeInTheDocument();
    const diffCoverage = within(coverages).getByRole("button", {
      name: /src\/lib\.rs/,
    });
    expect(within(diffCoverage).getByText("1 non couverte")).toBeInTheDocument();
    expect(within(diffCoverage).getByText("90 %")).toBeInTheDocument();
    expect(within(diffCoverage).getByText("85 / 100")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", {
      name: "Afficher le rapport global",
    }));
    coverages = screen.getByRole("list", {
      name: "Couverture par fichier",
    });
    expect(
      within(coverages).getByRole("button", { name: /src\/old\.rs/ }),
    ).toBeInTheDocument();
    expect(
      within(
        within(coverages).getByRole("button", { name: /src\/lib\.rs/ }),
      ).getByText("2 non couvertes"),
    ).toBeInTheDocument();
  });

  it("désactive le diff sans changement et affiche les états vides", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(
          makeScanDetail({
            id: "scan-42",
            branch: "main",
            commitSha: "abcdef1234567890",
            pullRequestId: null,
            status: "PASS",
            hasDiff: false,
            qualityGateSnapshot: null,
            issues: [],
            fileCoverages: [],
          }),
        );
      }
    });

    renderScanPage();
    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "Rapport d'analyse",
    });
    const header = within(heading.closest("header") as HTMLElement);
    expect(
      header.getByRole("switch", {
        name: "Vue du diff indisponible pour ce scan",
      }),
    ).toBeDisabled();
    expect(header.getByText("Aucun diff détecté")).toBeInTheDocument();
    expect(header.getByText("Quality Gate · Réussi")).toBeInTheDocument();
    expect(
      header.queryByText(/Quality Gate appliquée/),
    ).not.toBeInTheDocument();
    expect(header.queryByText(/PR /)).not.toBeInTheDocument();

    const issuesPanel = screen.getByRole("tabpanel");
    expect(
      within(issuesPanel).getByText("Aucun problème détecté"),
    ).toBeInTheDocument();
    expect(
      within(issuesPanel).getByText(
        "Aucun problème ne remonte pour ce périmètre.",
      ),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Couverture de code/ }));
    const coveragePanel = screen.getByRole("tabpanel");
    expect(
      within(coveragePanel).getByText(
        "Aucune mesure de couverture disponible",
      ),
    ).toBeInTheDocument();
    expect(
      within(coveragePanel).getByText(
        "Aucune mesure de couverture n’est disponible pour ce périmètre.",
      ),
    ).toBeInTheDocument();
  });

  it("ouvre le détail d’un problème, charge le code source et restaure le focus avec Échap", async () => {
    let resolveSource: (response: Response) => void = () => undefined;
    const sourcePromise = new Promise<Response>((resolve) => {
      resolveSource = resolve;
    });
    const sourceRequests: URL[] = [];
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(scanDetailFixture());
      }
      if (isSourceUrl(url)) {
        sourceRequests.push(url);
        return sourcePromise;
      }
    });

    renderScanPage();
    const issue = await screen.findByRole("button", {
      name: /clippy::unwrap_used/,
    });
    issue.focus();
    fireEvent.click(issue);

    const dialog = screen.getByRole("dialog", { name: "src/lib.rs" });
    expect(dialog).toHaveFocus();
    expect(within(dialog).getByText("Détail du problème")).toBeInTheDocument();
    expect(within(dialog).getByText("Avertissement")).toBeInTheDocument();
    expect(within(dialog).getByText("Nouveau code")).toBeInTheDocument();
    expect(
      within(dialog).getByText("clippy · clippy::unwrap_used · ligne 12"),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText("Évitez unwrap() dans le code de production."),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("status", { name: "Chargement du code source" }),
    ).toHaveTextContent("Chargement du code source…");
    expect(sourceRequests[0]?.searchParams.get("scanId")).toBe("scan-42");
    expect(sourceRequests[0]?.searchParams.get("filePath")).toBe("src/lib.rs");

    resolveSource(jsonResponse(makeSourceResponse()));
    const codeList = await within(dialog).findByRole("list", {
      name: "Code source",
    });
    expect(within(codeList).getByText("fn main() {")).toBeInTheDocument();
    expect(within(codeList).getByText("Ada Lovelace")).toBeInTheDocument();
    expect(within(codeList).getByText("a1b2c3d")).toBeInTheDocument();
    expect(
      within(codeList).getByTitle("Ligne concernée par le problème"),
    ).toHaveTextContent(/12/);

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(issue).toHaveFocus();
  });

  it("affiche la popup de couverture avec les lignes du diff puis celles du rapport global", async () => {
    const detail = scanDetailFixture();
    detail.fileCoverages = [
      makeFileCoverage({
        uncoveredLines: [12, 18],
        newUncoveredLines: [16],
      }),
    ];
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return jsonResponse(detail);
      }
      if (isSourceUrl(url)) {
        return jsonResponse(makeSourceResponse());
      }
    });

    renderScanPage();
    await screen.findByRole("heading", {
      level: 1,
      name: "Rapport d'analyse",
    });
    fireEvent.click(screen.getByRole("switch", {
      name: "Afficher uniquement le nouveau code",
    }));
    fireEvent.click(screen.getByRole("tab", { name: /Couverture de code/ }));
    const coverageRow = screen.getByRole("button", { name: /src\/lib\.rs/ });
    fireEvent.click(coverageRow);

    let dialog = await screen.findByRole("dialog", { name: "src/lib.rs" });
    const diffCodeList = await within(dialog).findByRole("list", {
      name: "Code source",
    });
    expect(within(dialog).getByText("Détail de couverture")).toBeInTheDocument();
    expect(within(dialog).getByText("Nouveau code")).toBeInTheDocument();
    expect(within(dialog).getByText("Couverture 90 %")).toBeInTheDocument();
    expect(within(dialog).getByText("1 ligne non couverte")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Lignes non couvertes du diff : 16"),
    ).toBeInTheDocument();
    const diffHighlights = within(diffCodeList).getAllByTitle(
      "Ligne non couverte du nouveau code",
    );
    expect(diffHighlights).toHaveLength(1);
    expect(diffHighlights[0]).toHaveTextContent(/16/);

    fireEvent.click(within(dialog).getByRole("button", { name: "Fermer" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("switch", {
      name: "Afficher le rapport global",
    }));
    fireEvent.click(screen.getByRole("button", { name: /src\/lib\.rs/ }));
    dialog = await screen.findByRole("dialog", { name: "src/lib.rs" });
    const globalCodeList = await within(dialog).findByRole("list", {
      name: "Code source",
    });
    expect(
      within(dialog).getByText("Lignes non couvertes : 12, 18"),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText("Nouveau code")).not.toBeInTheDocument();
    const globalHighlights = within(globalCodeList).getAllByTitle(
      "Ligne non couverte",
    );
    expect(globalHighlights).toHaveLength(2);
    expect(globalHighlights[0]).toHaveTextContent(/12/);
    expect(globalHighlights[1]).toHaveTextContent(/18/);

    fireEvent.click(
      within(dialog).getByRole("button", { name: "Fermer la popup" }),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("affiche les libellés de repli, les localisations et les cas limites de couverture", async () => {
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
              }),
              makeScanIssue({
                id: "issue-2",
                ruleId: "rule.range",
                startLine: 4,
                endLine: 8,
                severity: "note",
              }),
              makeScanIssue({
                id: "issue-3",
                ruleId: "rule.blank",
                startLine: 7,
                endLine: 7,
                severity: "   ",
              }),
            ],
            fileCoverages: [
              makeFileCoverage({
                id: "coverage-empty",
                filePath: "src/empty.rs",
                linesFound: 0,
                linesHit: 0,
                uncoveredLines: [],
                newUncoveredLines: [],
                newLinesFound: null,
                newLinesHit: null,
              }),
              makeFileCoverage({
                id: "coverage-full",
                filePath: "src/full.rs",
                linesFound: 2,
                linesHit: 2,
                uncoveredLines: [],
                newUncoveredLines: [],
                newLinesFound: 0,
                newLinesHit: 0,
              }),
            ],
          }),
        );
      }
    });

    renderScanPage();
    const heading = await screen.findByRole("heading", {
      level: 1,
      name: "Rapport d'analyse",
    });
    const header = within(heading.closest("header") as HTMLElement);
    fireEvent.click(
      header.getByRole("button", { name: "Quality Gate · Réussi" }),
    );
    expect(
      header.getByRole("heading", { level: 2, name: "Quality Gate" }),
    ).toBeInTheDocument();
    expect(
      header.getByText("Aucun seuil n’était configuré dans cet instantané."),
    ).toBeInTheDocument();

    const issues = screen.getByRole("list", { name: "Problèmes détectés" });
    const issueWithoutLine = within(issues).getByRole("button", {
      name: /rule\.no-line/,
    });
    expect(within(issueWithoutLine).getByText("Erreur")).toBeInTheDocument();
    expect(within(issueWithoutLine).getByText("README.md")).toBeInTheDocument();

    const issueRange = within(issues).getByRole("button", {
      name: /rule\.range/,
    });
    expect(within(issueRange).getByText("Note")).toBeInTheDocument();
    expect(within(issueRange).getByText("src/lib.rs:4-8")).toBeInTheDocument();

    const issueBlank = within(issues).getByRole("button", {
      name: /rule\.blank/,
    });
    expect(within(issueBlank).getByText("INFO")).toBeInTheDocument();
    expect(within(issueBlank).getByText("src/lib.rs:7")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Couverture de code/ }));
    const coverages = screen.getByRole("list", {
      name: "Couverture par fichier",
    });
    const emptyCoverage = within(coverages).getByRole("button", {
      name: /src\/empty\.rs/,
    });
    expect(within(emptyCoverage).getAllByText("—")).toHaveLength(2);
    expect(within(emptyCoverage).getByText("0 / 0")).toBeInTheDocument();
    expect(within(emptyCoverage).getByText("Aucune ligne")).toBeInTheDocument();

    const fullCoverage = within(coverages).getByRole("button", {
      name: /src\/full\.rs/,
    });
    expect(within(fullCoverage).getByText("100 %")).toBeInTheDocument();
    expect(within(fullCoverage).getByText("—")).toBeInTheDocument();
    expect(within(fullCoverage).getByText("2 / 2")).toBeInTheDocument();
    expect(
      within(fullCoverage).getByText("100 % couvert"),
    ).toBeInTheDocument();
  });

  it("déconnecte lorsque le chargement du code source renvoie 401", async () => {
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

    renderScanPage();
    const coverageTab = await screen.findByRole("tab", {
      name: /Couverture de code/,
    });
    fireEvent.click(coverageTab);
    fireEvent.click(
      screen.getByRole("button", { name: /src\/lib\.rs/ }),
    );

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(readSessionAuthorization()).toBeNull();
    });
  });

  it("affiche l’erreur du fournisseur dans la popup et permet de réessayer", async () => {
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

    renderScanPage();
    fireEvent.click(
      await screen.findByRole("button", { name: /src\/lib\.rs/ }),
    );

    const dialog = screen.getByRole("dialog", { name: "src/lib.rs" });
    expect(await within(dialog).findByRole("alert")).toHaveTextContent(
      "La récupération du code source n’est pas disponible : aucune forge SCM n’est configurée sur le serveur.",
    );
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Réessayer" }),
    );

    expect(
      await within(dialog).findByRole("list", { name: "Code source" }),
    ).toBeInTheDocument();
    expect(sourceCalls).toBe(2);
  });

  it("affiche un état introuvable pour un scan inconnu", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return apiErrorResponse(404, "not_found", "scan not found");
      }
    });

    renderScanPage();

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Scan introuvable",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Retour au projet/ }),
    ).toHaveAttribute("href", "/projects/core-api");
  });

  it("affiche une erreur de chargement et relance la requête du scan", async () => {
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

    renderScanPage();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Impossible de charger le rapport de scan (HTTP 500).",
    );
    fireEvent.click(screen.getByRole("button", { name: "Réessayer" }));

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Rapport d'analyse",
      }),
    ).toBeInTheDocument();
    expect(scanCalls).toBe(2);
  });

  it("déconnecte lorsque le chargement du scan renvoie 401", async () => {
    stubFetch((url) => {
      if (isScanUrl(url)) {
        return apiErrorResponse(
          401,
          "unauthorized",
          "invalid admin credentials",
        );
      }
    });

    renderScanPage();

    expect(
      await screen.findByRole("heading", { level: 1, name: "Connexion" }),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(readSessionAuthorization()).toBeNull();
    });
  });
});
